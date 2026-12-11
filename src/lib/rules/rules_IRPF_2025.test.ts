import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_STATEMENT_WITH_BUYS_2024,
  ACTIVITY_STATEMENT_WITH_SELLS_2025,
  DIVIDEND_REPORT_BASIC_2025,
} from '../__fixtures__'
import { parseIbkrActivityStatement } from '../parser/ibkr/activity-statement'
import { parseIbkrDividendReport } from '../parser/ibkr/dividend-report'
import type { StatementDocument } from '../parser/types'
import { applyRulesIrpf2025 } from './rules_IRPF_2025'

describe('applyRulesIrpf2025', () => {
  it('suma en Casilla 0029 solo los dividendos cash del ejercicio', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const irpf = applyRulesIrpf2025(doc)
    // cash: ENG 30.40 + MO 10.80 + UCB 40.00 + APLE-cash 3.60 = 84.80
    expect(irpf.casillaDividendos.ingresosIntegros).toBeCloseTo(84.8, 2)
  })

  it('pone SOLO las retenciones españolas en Casilla 0029 / Retenciones', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const irpf = applyRulesIrpf2025(doc)
    expect(irpf.casillaDividendos.retenciones).toBeCloseTo(5.78, 2)
  })

  it('suma rendimientos extranjeros excluyendo España', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const irpf = applyRulesIrpf2025(doc)
    // foreign cash: MO 10.80 + UCB 40.00 + APLE-cash 3.60 = 54.40
    expect(irpf.dobleImposicionInternacional.rendimientosEur).toBeCloseTo(
      54.4,
      2,
    )
  })

  it('aplica el tope del convenio por país y calcula excedente', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const irpf = applyRulesIrpf2025(doc)
    const be = irpf.dobleImposicionInternacional.porPais.find(
      (p) => p.country === 'BE',
    )
    // BE: bruto 40, retenido 12, convenio 15% → cap 6, deducible 6, excedente 6
    expect(be?.withholdingCapEur).toBeCloseTo(6.0, 2)
    expect(be?.deductibleEur).toBeCloseTo(6.0, 2)
    expect(be?.excessEur).toBeCloseTo(6.0, 2)
  })

  it('suma deducible y excedente globales correctamente', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const irpf = applyRulesIrpf2025(doc)
    // BE: cap 6, deducible 6, excedente 6.
    // US: gross tributable 14.40 (MO 10.80 + APLE cash 3.60), cap 15% = 2.16.
    //   Retención USA atada al cash = MO 1.62 + APLE 0.64 (Summary.Withhold completo) = 2.26
    //   Deducible = 2.16, excedente = 0.10 (artefacto del ROC parcial de APLE)
    // Totales: deducible 8.16, excedente 6.10.
    expect(
      irpf.dobleImposicionInternacional.impuestoSatisfechoEur,
    ).toBeCloseTo(8.16, 2)
    expect(
      irpf.dobleImposicionInternacional.impuestoExcedenteEur,
    ).toBeCloseTo(6.1, 2)
  })

  it('emite aviso withholding-exceeds-treaty anclado al país BE', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const irpf = applyRulesIrpf2025(doc)
    const beAviso = irpf.avisos.find(
      (a) =>
        a.code === 'withholding-exceeds-treaty' && a.anchorCountry === 'BE',
    )
    expect(beAviso).toBeDefined()
    expect(beAviso?.severity).toBe('warn')
  })

  it('NO incluye los dividendos ROC (N2IU) en los totales tributables', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const irpf = applyRulesIrpf2025(doc)
    const sg = irpf.dobleImposicionInternacional.porPais.find(
      (p) => p.country === 'SG',
    )
    // N2IU es 100% ROC → SG no debería aparecer en la deducción por doble imposición.
    expect(sg).toBeUndefined()
  })

  it('identifica el motor con el prefijo IRPF_2025', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const irpf = applyRulesIrpf2025(doc)
    expect(irpf.motorReglasVersion).toMatch(/^IRPF_2025/)
  })
})

describe('applyRulesIrpf2025 — ejercicio distinto de 2025', () => {
  it('no avisa cuando el extracto es de 2025', () => {
    const irpf = applyRulesIrpf2025(parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025))
    expect(irpf.avisos.some((a) => a.code === 'rules-year-mismatch')).toBe(false)
  })

  it('avisa (warn) cuando se aplica a un extracto de otro ejercicio', () => {
    const doc2024 = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_BUYS_2024)
    const irpf = applyRulesIrpf2025(doc2024)
    const notice = irpf.avisos.find((a) => a.code === 'rules-year-mismatch')
    expect(notice?.severity).toBe('warn')
    expect(notice?.message).toContain('2024')
    expect(notice?.message).toContain('2025')
  })
})

describe('applyRulesIrpf2025 — tipos de cambio y ejercicios posteriores', () => {
  it('propaga al resumen los avisos de tipo de cambio del parser', () => {
    const doc: StatementDocument = {
      ...parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_SELLS_2025),
    }
    doc.warnings = [
      ...doc.warnings,
      { severity: 'warn', code: 'fx-rate-missing', message: 'USD: 1 movimiento(s) sin tipo de cambio BCE.' },
      { severity: 'warn', code: 'fx-currency-unsupported', message: 'TWD: divisa no publicada por el BCE.' },
    ]
    const irpf = applyRulesIrpf2025(doc)
    const fx = irpf.avisos.filter((a) => a.code.startsWith('parser-fx-'))
    expect(fx.map((a) => a.code).sort()).toEqual([
      'parser-fx-currency-unsupported',
      'parser-fx-rate-missing',
    ])
    expect(fx.every((a) => a.severity === 'warn')).toBe(true)
  })

  it('laterDocs no añade ventas al ejercicio ni altera sus totales', () => {
    const prior = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_BUYS_2024)
    const current = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_SELLS_2025)
    // Un «2026» fabricado reutilizando el extracto de ventas con otras fechas.
    const later = parseIbkrActivityStatement(
      ACTIVITY_STATEMENT_WITH_SELLS_2025.replaceAll('2025', '2026'),
    )
    expect(later.taxYear).toBe(2026)

    const base = applyRulesIrpf2025(current, { priorDocs: [prior] })
    const withLater = applyRulesIrpf2025(current, { priorDocs: [prior], laterDocs: [later] })
    expect(withLater.plusvalias?.rows.length).toBe(base.plusvalias?.rows.length)
    expect(withLater.plusvalias?.netoEur).toBeCloseTo(base.plusvalias!.netoEur, 2)
    expect(
      withLater.plusvalias?.rows.every((r) => r.saleDate.startsWith('2025')),
    ).toBe(true)
  })
})
