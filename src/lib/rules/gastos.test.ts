import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_STATEMENT_WITH_FEES_2025,
  ACTIVITY_STATEMENT_WITH_SELLS_2025,
  DIVIDEND_REPORT_BASIC_2025,
} from '../__fixtures__'
import { getBceRateToEur } from '../fx/bce'
import { parseIbkrActivityStatement } from '../parser/ibkr/activity-statement'
import { parseIbkrDividendReport } from '../parser/ibkr/dividend-report'
import { mergeIbkrStatements } from '../parser/merge'
import type { FeeEvent, StatementDocument } from '../parser/types'
import { computeGastosAdministracionDeposito } from './gastos'
import { applyRulesIrpf2025 } from './rules_IRPF_2025'

const usdRate = getBceRateToEur('USD', '2025-03-20')!.rate

function feesDoc(): StatementDocument {
  return parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_FEES_2025)
}

/** Documento mínimo con las comisiones indicadas (para casos límite). */
function docWithFees(fees: Array<Partial<FeeEvent> & Pick<FeeEvent, 'feeType' | 'amount'>>): StatementDocument {
  const base = feesDoc()
  return {
    ...base,
    events: fees.map((f, i) => ({
      id: `fee-${i}`,
      kind: 'fee' as const,
      date: '2025-06-01',
      provenance: { source: 'ibkr-csv' as const, section: 'Tarifas', rowIndex: i, raw: { 'Descripción': `Fee ${i}` } },
      ...f,
    })),
  }
}

const eur = (amount: number) => ({ amount, currency: 'EUR', eur: amount, fxRate: 1, fxDate: '2025-06-01' })
const twd = (amount: number) => ({ amount, currency: 'TWD', eur: 0, fxRate: 0, fxDate: '2025-06-01' })

describe('computeGastosAdministracionDeposito', () => {
  it('suma solo las comisiones de custodia del ejercicio con tipo de cambio', () => {
    const { gastos } = computeGastosAdministracionDeposito(feesDoc(), 2025)
    // 2,00 € (sin valor) + 1,50 € (ENG) + 3,00 USD (MO).
    expect(gastos?.custodia.totalEur).toBeCloseTo(2 + 1.5 + 3 * usdRate, 6)
    expect(gastos?.casilla).toBe('0037')
  })

  it('deja fuera las comisiones sin tipo de cambio (TWD), contadas y agregadas por divisa', () => {
    const { gastos, notices } = computeGastosAdministracionDeposito(feesDoc(), 2025)
    const twdRows = gastos!.custodia.rows.filter((r) => r.currency === 'TWD')
    expect(twdRows).toHaveLength(3)
    expect(twdRows.every((r) => r.hasMissingFx && r.eur === 0 && r.fxRate === 0)).toBe(true)
    expect(gastos!.custodia.rowsExcludedMissingFx).toBe(3)
    // 100 + 150 de cargo − 20 de devolución.
    expect(gastos!.custodia.pendingFx).toEqual([{ currency: 'TWD', count: 3, amount: 230 }])

    const notice = notices.find((n) => n.code === 'gastos-fx-missing')
    expect(notice?.severity).toBe('warn')
    expect(notice?.message).toContain('230.00 TWD')
    expect(notice?.message).toContain('0037')
  })

  it('lista las comisiones de ADR aparte, sin sumarlas al total de custodia', () => {
    const { gastos, notices } = computeGastosAdministracionDeposito(feesDoc(), 2025)
    expect(gastos!.adr.rows).toHaveLength(1)
    expect(gastos!.adr.rows[0].symbol).toBe('MO')
    expect(gastos!.adr.totalEur).toBeCloseTo(0.3 * usdRate, 6)
    expect(gastos!.custodia.rows.some((r) => r.feeType === 'adr-fee')).toBe(false)

    const notice = notices.find((n) => n.code === 'gastos-adr-posible')
    expect(notice?.severity).toBe('info')
    expect(notice?.message).toMatch(/consulta con un asesor/)
  })

  it('ignora intereses de margen y otras comisiones', () => {
    const { gastos } = computeGastosAdministracionDeposito(feesDoc(), 2025)
    const all = [...gastos!.custodia.rows, ...gastos!.adr.rows]
    expect(all.some((r) => /margen|Market data/.test(r.description))).toBe(false)
    expect(all).toHaveLength(7)
  })

  it('excluye las comisiones de otros ejercicios y lo avisa', () => {
    const { gastos, notices } = computeGastosAdministracionDeposito(feesDoc(), 2025)
    expect(gastos!.eventsOutsideYear).toBe(2)
    expect(gastos!.custodia.rows.every((r) => r.date.startsWith('2025'))).toBe(true)
    expect(notices.find((n) => n.code === 'gastos-fuera-ejercicio')?.message).toContain('2 comisión(es)')
  })

  it('atribuye a extranjero la custodia de valores no españoles y la no identificada', () => {
    const { gastos } = computeGastosAdministracionDeposito(feesDoc(), 2025)
    const byDesc = new Map(gastos!.custodia.rows.map((r) => [r.description, r]))
    expect(byDesc.get('Custodian Safekeeping Fee EUR')?.attribution).toBe('unknown')
    expect(byDesc.get('Custodian Fee ENG')?.attribution).toBe('spain')
    expect(byDesc.get('Custodian Fee MO')?.attribution).toBe('foreign')
    // Sin ENG (español) y sin TWD (sin tipo de cambio).
    expect(gastos!.atribuidosExtranjeroEur).toBeCloseTo(2 + 3 * usdRate, 6)
  })

  it('conserva la trazabilidad hasta la fila del extracto', () => {
    const { gastos } = computeGastosAdministracionDeposito(feesDoc(), 2025)
    const mo = gastos!.custodia.rows.find((r) => r.description === 'Custodian Fee MO')!
    expect(mo.section).toBe('Tarifas')
    expect(mo.rowIndex).toBeGreaterThan(0)
    expect(mo.eventId).toBeTruthy()
    expect(mo.amount).toBe(3)
    expect(mo.currency).toBe('USD')
  })

  it('expresa los cargos como coste positivo y las devoluciones en negativo', () => {
    const { gastos } = computeGastosAdministracionDeposito(feesDoc(), 2025)
    const refund = gastos!.custodia.rows.find((r) => r.description.endsWith('refund'))!
    expect(refund.amount).toBe(-20)
    const eurFee = gastos!.custodia.rows.find((r) => r.description === 'Custodian Safekeeping Fee EUR')!
    expect(eurFee.eur).toBe(2)
  })

  it('devuelve gastos undefined si no hay comisiones de custodia ni de ADR', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_SELLS_2025)
    const result = computeGastosAdministracionDeposito(doc, 2025)
    expect(result.gastos).toBeUndefined()
    expect(result.notices).toEqual([])
  })

  it('con todas las comisiones en una divisa sin tipo, el total es 0 y está marcado como incompleto', () => {
    const doc = docWithFees([
      { feeType: 'custody', amount: twd(-50) },
      { feeType: 'custody', amount: twd(-70) },
    ])
    const { gastos, notices } = computeGastosAdministracionDeposito(doc, 2025)
    expect(gastos!.custodia.totalEur).toBe(0)
    expect(gastos!.custodia.rowsExcludedMissingFx).toBe(2)
    expect(gastos!.atribuidosExtranjeroEur).toBe(0)
    expect(notices.map((n) => n.code)).toEqual(['gastos-fx-missing'])
  })

  it('no devuelve un total negativo si las devoluciones superan los cargos', () => {
    const doc = docWithFees([
      { feeType: 'custody', amount: eur(-1) },
      { feeType: 'custody', amount: eur(3) },
    ])
    const { gastos } = computeGastosAdministracionDeposito(doc, 2025)
    expect(gastos!.custodia.totalEur).toBe(0)
    expect(gastos!.atribuidosExtranjeroEur).toBe(0)
  })

  it('no pinta -0 en un cargo de importe 0', () => {
    const doc = docWithFees([{ feeType: 'custody', amount: eur(0) }])
    const { gastos } = computeGastosAdministracionDeposito(doc, 2025)
    expect(Object.is(gastos!.custodia.rows[0].eur, -0)).toBe(false)
    expect(Object.is(gastos!.custodia.rows[0].amount, -0)).toBe(false)
  })
})

describe('applyRulesIrpf2025 — gastos y doble imposición', () => {
  const merged = () =>
    mergeIbkrStatements(
      parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025),
      parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_FEES_2025),
    )!

  it('expone los gastos en el resumen', () => {
    const irpf = applyRulesIrpf2025(merged())
    expect(irpf.gastos?.custodia.totalEur).toBeCloseTo(2 + 1.5 + 3 * usdRate, 6)
    expect(irpf.avisos.some((a) => a.code === 'gastos-fx-missing')).toBe(true)
  })

  it('minora los rendimientos netos del extranjero con la custodia atribuible', () => {
    const irpf = applyRulesIrpf2025(merged())
    const dti = irpf.dobleImposicionInternacional
    const attributed = 2 + 3 * usdRate
    expect(dti.rendimientosIntegrosEur).toBeCloseTo(54.4, 2)
    expect(dti.gastosAtribuidosEur).toBeCloseTo(attributed, 6)
    expect(dti.rendimientosEur).toBeCloseTo(dti.rendimientosIntegrosEur - attributed, 6)
  })

  it('no toca el impuesto satisfecho ni el tope del convenio (van sobre el bruto)', () => {
    const withFees = applyRulesIrpf2025(merged())
    const without = applyRulesIrpf2025(parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025))
    expect(withFees.dobleImposicionInternacional.impuestoSatisfechoEur).toBeCloseTo(
      without.dobleImposicionInternacional.impuestoSatisfechoEur,
      6,
    )
    expect(withFees.dobleImposicionInternacional.porPais).toEqual(
      without.dobleImposicionInternacional.porPais,
    )
  })

  it('no minora la renta extranjera con las comisiones de ADR ni la custodia de valores españoles', () => {
    const irpf = applyRulesIrpf2025(merged())
    const { gastos } = irpf
    expect(irpf.dobleImposicionInternacional.gastosAtribuidosEur).toBeCloseTo(
      gastos!.custodia.totalEur - 1.5,
      6,
    )
  })

  it('sin comisiones, el rendimiento neto extranjero coincide con el íntegro', () => {
    const irpf = applyRulesIrpf2025(parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025))
    expect(irpf.gastos).toBeUndefined()
    const dti = irpf.dobleImposicionInternacional
    expect(dti.gastosAtribuidosEur).toBe(0)
    expect(dti.rendimientosEur).toBe(dti.rendimientosIntegrosEur)
  })

  it('el rendimiento neto extranjero nunca es negativo', () => {
    const doc = docWithFees([{ feeType: 'custody', amount: eur(-500) }])
    const irpf = applyRulesIrpf2025(doc)
    expect(irpf.gastos?.atribuidosExtranjeroEur).toBe(500)
    expect(irpf.dobleImposicionInternacional.rendimientosIntegrosEur).toBe(0)
    expect(irpf.dobleImposicionInternacional.rendimientosEur).toBe(0)
  })
})
