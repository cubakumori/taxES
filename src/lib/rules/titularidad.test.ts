import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_STATEMENT_WITH_BUYS_2024,
  ACTIVITY_STATEMENT_WITH_FEES_2025,
  ACTIVITY_STATEMENT_WITH_INTEREST_2025,
  ACTIVITY_STATEMENT_WITH_SELLS_2025,
  DIVIDEND_REPORT_BASIC_2025,
} from '../__fixtures__'
import { parseIbkrActivityStatement } from '../parser/ibkr/activity-statement'
import { parseIbkrDividendReport } from '../parser/ibkr/dividend-report'
import type { DividendEvent, TradeEvent } from '../parser/types'
import { applyRules, TITULARIDAD_NOTICE_CODE } from './engines'
import {
  applyOwnershipShare,
  isValidTitularidad,
  ownershipShare,
  parsePorcentaje,
  type Titularidad,
} from './titularidad'

const SEPARADA_50: Titularidad = { modo: 'separada', porcentaje: 50 }
const CONJUNTA: Titularidad = { modo: 'conjunta', porcentaje: 100 }

const dividends = () => parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
const buys2024 = () => parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_BUYS_2024)
const sells2025 = () => parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_SELLS_2025)

describe('parsePorcentaje', () => {
  it('admite coma o punto decimal y el signo %', () => {
    expect(parsePorcentaje('50')).toBe(50)
    expect(parsePorcentaje('33,33')).toBe(33.33)
    expect(parsePorcentaje('33.33')).toBe(33.33)
    expect(parsePorcentaje(' 25 % ')).toBe(25)
    expect(parsePorcentaje('100')).toBe(100)
  })

  it('rechaza 0, más de 100 y lo que no es un número', () => {
    expect(parsePorcentaje('0')).toBeNull()
    expect(parsePorcentaje('100,01')).toBeNull()
    expect(parsePorcentaje('-10')).toBeNull()
    expect(parsePorcentaje('la mitad')).toBeNull()
    expect(parsePorcentaje('')).toBeNull()
  })
})

describe('ownershipShare e isValidTitularidad', () => {
  it('solo reparte con declaración por separado', () => {
    expect(ownershipShare(undefined)).toBe(1)
    expect(ownershipShare({ modo: 'unico', porcentaje: 100 })).toBe(1)
    expect(ownershipShare(CONJUNTA)).toBe(1)
    expect(ownershipShare(SEPARADA_50)).toBe(0.5)
  })

  it('valida modo y porcentaje', () => {
    expect(isValidTitularidad(SEPARADA_50)).toBe(true)
    expect(isValidTitularidad({ modo: 'separada', porcentaje: 0 })).toBe(false)
    expect(isValidTitularidad({ modo: 'separada', porcentaje: 150 })).toBe(false)
    expect(isValidTitularidad({ modo: 'otro', porcentaje: 50 })).toBe(false)
    expect(isValidTitularidad(null)).toBe(false)
    expect(isValidTitularidad('separada')).toBe(false)
  })
})

describe('applyOwnershipShare', () => {
  it('con la cuenta entera devuelve el mismo documento', () => {
    const doc = dividends()
    expect(applyOwnershipShare(doc, 1)).toBe(doc)
  })

  it('reparte los importes, no el tipo de cambio ni las cantidades', () => {
    const doc = sells2025()
    const half = applyOwnershipShare(doc, 0.5)
    const sell = doc.events.find((e): e is TradeEvent => e.kind === 'trade')!
    const halfSell = half.events.find((e): e is TradeEvent => e.kind === 'trade')!
    expect(halfSell.quantity).toBe(sell.quantity)
    expect(halfSell.gross.amount).toBeCloseTo(sell.gross.amount / 2, 10)
    expect(halfSell.gross.eur).toBeCloseTo(sell.gross.eur / 2, 10)
    expect(halfSell.gross.fxRate).toBe(sell.gross.fxRate)
    expect(halfSell.pricePerUnit.amount).toBeCloseTo(sell.pricePerUnit.amount / 2, 10)
    expect(halfSell.commission.eur).toBeCloseTo(sell.commission.eur / 2, 10)
  })

  it('no toca el documento original y reparte también los totales de la fuente', () => {
    const doc = dividends()
    const before = JSON.stringify(doc)
    const half = applyOwnershipShare(doc, 0.5)
    expect(JSON.stringify(doc)).toBe(before)
    const first = doc.events.find((e): e is DividendEvent => e.kind === 'dividend')!
    const halfFirst = half.events.find((e): e is DividendEvent => e.kind === 'dividend')!
    expect(halfFirst.gross.eur).toBeCloseTo(first.gross.eur / 2, 10)
    if (doc.sourceTotals?.dividendGrossEur !== undefined) {
      expect(half.sourceTotals?.dividendGrossEur).toBeCloseTo(
        doc.sourceTotals.dividendGrossEur / 2,
        10,
      )
    }
  })

  it('rechaza una parte fuera de rango', () => {
    expect(() => applyOwnershipShare(dividends(), 0)).toThrow()
    expect(() => applyOwnershipShare(dividends(), 1.5)).toThrow()
  })
})

describe('motor con varios titulares', () => {
  it('por separado: dividendos, retenciones y doble imposición a la parte del titular', () => {
    const full = applyRules(dividends())
    const half = applyRules(dividends(), { titularidad: SEPARADA_50 })
    expect(full.casillaDividendos.ingresosIntegros).toBeGreaterThan(0)
    expect(half.casillaDividendos.ingresosIntegros).toBeCloseTo(
      full.casillaDividendos.ingresosIntegros / 2,
      8,
    )
    expect(half.casillaDividendos.retenciones).toBeCloseTo(full.casillaDividendos.retenciones / 2, 8)
    const dti = full.dobleImposicionInternacional
    const halfDti = half.dobleImposicionInternacional
    expect(dti.impuestoSatisfechoEur).toBeGreaterThan(0)
    expect(halfDti.impuestoSatisfechoEur).toBeCloseTo(dti.impuestoSatisfechoEur / 2, 8)
    expect(halfDti.rendimientosEur).toBeCloseTo(dti.rendimientosEur / 2, 8)
    expect(halfDti.impuestoExcedenteEur).toBeCloseTo(dti.impuestoExcedenteEur / 2, 8)
    expect(half.titularidad).toEqual(SEPARADA_50)
    const notice = half.avisos.find((a) => a.code === TITULARIDAD_NOTICE_CODE)
    expect(notice?.message).toContain('50 %')
  })

  it('por separado: plusvalías FIFO con el coste de años anteriores también repartido', () => {
    const full = applyRules(sells2025(), { priorDocs: [buys2024()] })
    const half = applyRules(sells2025(), {
      priorDocs: [buys2024()],
      titularidad: SEPARADA_50,
    })
    const p = full.plusvalias!
    const h = half.plusvalias!
    expect(p.netoEur).not.toBe(0)
    expect(h.totalValorTransmisionEur).toBeCloseTo(p.totalValorTransmisionEur / 2, 8)
    expect(h.totalValorAdquisicionEur).toBeCloseTo(p.totalValorAdquisicionEur / 2, 8)
    expect(h.netoEur).toBeCloseTo(p.netoEur / 2, 8)
    // Los avisos de base incompleta no cambian: las cantidades son las mismas.
    expect(h.rows.map((r) => r.quantity)).toEqual(p.rows.map((r) => r.quantity))
  })

  it('por separado: gastos de custodia e intereses a la parte del titular', () => {
    const fees = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_FEES_2025)
    const interest = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_INTEREST_2025)
    const quarter: Titularidad = { modo: 'separada', porcentaje: 25 }
    const g = applyRules(fees).gastos!
    const gq = applyRules(fees, { titularidad: quarter }).gastos!
    expect(g.custodia.totalEur).toBeGreaterThan(0)
    expect(gq.custodia.totalEur).toBeCloseTo(g.custodia.totalEur / 4, 8)
    const i = applyRules(interest).intereses!
    const iq = applyRules(interest, { titularidad: quarter }).intereses!
    expect(i.ingresosIntegros).toBeGreaterThan(0)
    expect(iq.ingresosIntegros).toBeCloseTo(i.ingresosIntegros / 4, 8)
  })

  it('declaración conjunta: importes de la cuenta completa, con aviso', () => {
    const full = applyRules(dividends())
    const joint = applyRules(dividends(), { titularidad: CONJUNTA })
    expect(joint.casillaDividendos.ingresosIntegros).toBe(full.casillaDividendos.ingresosIntegros)
    expect(joint.titularidad).toEqual(CONJUNTA)
    expect(joint.avisos.some((a) => a.code === TITULARIDAD_NOTICE_CODE)).toBe(true)
  })

  it('un solo titular: ni campo ni aviso', () => {
    const single = applyRules(dividends(), { titularidad: { modo: 'unico', porcentaje: 100 } })
    expect(single.titularidad).toBeUndefined()
    expect(single.avisos.some((a) => a.code === TITULARIDAD_NOTICE_CODE)).toBe(false)
  })
})
