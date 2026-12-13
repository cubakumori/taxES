import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_STATEMENT_WITH_BUYS_2024,
  ACTIVITY_STATEMENT_WITH_FEES_2025,
  ACTIVITY_STATEMENT_WITH_INTEREST_2025,
  ACTIVITY_STATEMENT_WITH_SELLS_2025,
} from '../__fixtures__'
import { parseIbkrActivityStatement } from '../parser/ibkr/activity-statement'
import { type InterestEvent, isFxMissing } from '../parser/types'
import { applyRules } from '../rules/engines'
import {
  applyManualFx,
  collectFxToEnter,
  MANUAL_FX_WARNING_CODE,
  type ManualFxRate,
  mergeManualFxRates,
  missingFxKeys,
  parseUnitsPerEur,
} from './manual'

const rate = (currency: string, date: string, unitsPerEur: number): ManualFxRate => ({
  currency,
  date,
  unitsPerEur,
  enteredAt: '2026-12-13T10:00:00.000Z',
})

const interestDoc = () => parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_INTEREST_2025)
const feesDoc = () => parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_FEES_2025)

/** Las operaciones de MO pasan a TWD, divisa que el BCE no publica. */
const toTwd = (csv: string) => csv.replaceAll(',EUR,MO,', ',TWD,MO,')
const twdBuys2024 = () => parseIbkrActivityStatement(toTwd(ACTIVITY_STATEMENT_WITH_BUYS_2024))
const twdSells2025 = () => parseIbkrActivityStatement(toTwd(ACTIVITY_STATEMENT_WITH_SELLS_2025))

describe('parseUnitsPerEur', () => {
  it.each([
    ['32,95', 32.95],
    ['32.95', 32.95],
    [' 7,8 ', 7.8],
    ['1.234,5', 1234.5],
    ['35', 35],
  ])('lee «%s»', (text, value) => {
    expect(parseUnitsPerEur(text)).toBe(value)
  })

  it.each(['', '0', '-3', 'abc', '1,2,3', '1e3'])('rechaza «%s»', (text) => {
    expect(parseUnitsPerEur(text)).toBeNull()
  })
})

describe('applyManualFx', () => {
  it('devuelve el mismo documento si no hay tipos', () => {
    const doc = interestDoc()
    expect(applyManualFx(doc, [])).toBe(doc)
    expect(applyManualFx(doc, [rate('TWD', '2025-01-01', 35)])).toBe(doc)
  })

  it('convierte los importes sin tipo y los marca como manuales', () => {
    const doc = applyManualFx(interestDoc(), [rate('CNH', '2025-04-03', 8)])
    const cnh = doc.events.find(
      (e): e is InterestEvent => e.kind === 'interest' && e.gross.currency === 'CNH',
    )!
    expect(cnh.gross).toMatchObject({ fxRate: 1 / 8, eur: 10 / 8, fxManual: true })
    expect(isFxMissing(cnh.gross)).toBe(false)
  })

  it('no toca el documento original ni los importes con tipo del BCE', () => {
    const original = interestDoc()
    const doc = applyManualFx(original, [
      rate('CNH', '2025-04-03', 8),
      rate('USD', '2025-03-04', 2),
    ])
    const usd = doc.events.find(
      (e): e is InterestEvent => e.kind === 'interest' && e.gross.currency === 'USD',
    )!
    expect(usd.gross.fxManual).toBeUndefined()
    expect(usd.gross.fxRate).not.toBe(0.5)
    const cnhOriginal = original.events.find(
      (e): e is InterestEvent => e.kind === 'interest' && e.gross.currency === 'CNH',
    )!
    expect(isFxMissing(cnhOriginal.gross)).toBe(true)
  })

  it('quita el aviso del parser si ya no queda nada sin tipo en la divisa', () => {
    const before = interestDoc()
    expect(before.warnings.some((w) => w.message.startsWith('CNH:'))).toBe(true)
    const doc = applyManualFx(before, [rate('CNH', '2025-04-03', 8)])
    expect(doc.warnings.some((w) => w.message.startsWith('CNH:'))).toBe(false)
    const info = doc.warnings.find((w) => w.code === MANUAL_FX_WARNING_CODE)
    expect(info?.severity).toBe('info')
    expect(info?.message).toContain('1 en CNH')
  })

  it('mantiene el aviso con lo que queda si solo se dan algunos tipos', () => {
    const before = feesDoc()
    const twdDates = [...missingFxKeys([before])].filter((k) => k.startsWith('TWD|'))
    expect(twdDates.length).toBeGreaterThan(1)
    const [, firstDate] = twdDates[0].split('|')
    const doc = applyManualFx(before, [rate('TWD', firstDate, 35)])
    const w = doc.warnings.find((x) => x.message.startsWith('TWD:'))
    expect(w?.message).toContain('quedan')
    expect(missingFxKeys([doc]).size).toBe(missingFxKeys([before]).size - 1)
  })
})

describe('mergeManualFxRates', () => {
  it('añade los que faltan, conserva los actuales y descarta los inválidos', () => {
    const current = [rate('TWD', '2025-01-10', 35)]
    const merged = mergeManualFxRates(current, [
      rate('TWD', '2025-01-10', 99),
      rate('CNH', '2025-04-03', 8),
      rate('XYZ1', '2025-04-03', 8),
      rate('CNH', '2025-04-04', -1),
    ])
    expect(merged).toEqual([rate('TWD', '2025-01-10', 35), rate('CNH', '2025-04-03', 8)])
  })
})

describe('collectFxToEnter', () => {
  it('lista intereses y comisiones de custodia del ejercicio sin tipo', () => {
    const interest = collectFxToEnter(interestDoc(), [], 2025, [])
    expect(interest).toEqual([
      expect.objectContaining({
        currency: 'CNH',
        date: '2025-04-03',
        totalAmount: 10,
        uses: [expect.objectContaining({ kind: 'interes' })],
      }),
    ])
    const fees = collectFxToEnter(feesDoc(), [], 2025, [])
    expect(fees.length).toBeGreaterThan(0)
    expect(fees.every((f) => f.currency === 'TWD')).toBe(true)
    expect(fees.flatMap((f) => f.uses).every((u) => u.kind === 'custodia' || u.kind === 'adr')).toBe(
      true,
    )
  })

  it('incluye la venta y las compras de años anteriores que forman su coste', () => {
    const items = collectFxToEnter(twdSells2025(), [twdBuys2024()], 2025, [])
    expect(items.map((i) => [i.currency, i.date, i.uses[0]?.kind])).toEqual([
      ['TWD', '2024-06-20', 'compra'],
      ['TWD', '2025-08-01', 'venta'],
    ])
    // Precio y comisión de la misma operación cuentan como un solo uso.
    expect(items[0]?.uses).toHaveLength(1)
    expect(items[0]?.totalAmount).toBe(801)
  })

  it('adjunta el tipo ya introducido', () => {
    const items = collectFxToEnter(interestDoc(), [], 2025, [rate('CNH', '2025-04-03', 8)])
    expect(items[0]?.rate?.unitsPerEur).toBe(8)
  })
})

describe('motor con tipos manuales', () => {
  it('suma el interés convertido a mano y lo señala', () => {
    const summary = applyRules(applyManualFx(interestDoc(), [rate('CNH', '2025-04-03', 8)]))
    const i = summary.intereses!
    expect(i.rowsExcludedMissingFx).toBe(0)
    expect(i.rows.find((r) => r.currency === 'CNH')).toMatchObject({
      fxManual: true,
      hasMissingFx: false,
      eur: 1.25,
    })
    expect(summary.avisos.some((a) => a.code === MANUAL_FX_WARNING_CODE)).toBe(true)
    expect(summary.avisos.some((a) => a.code === 'intereses-fx-missing')).toBe(false)
  })

  it('calcula la plusvalía FIFO con tipos manuales en la venta y en la compra', () => {
    const rates = [rate('TWD', '2024-06-20', 32), rate('TWD', '2025-08-01', 36)]
    const without = applyRules(twdSells2025(), { priorDocs: [twdBuys2024()] })
    expect(without.plusvalias?.rows.find((r) => r.symbol === 'MO')?.hasMissingFx).toBe(true)

    const summary = applyRules(applyManualFx(twdSells2025(), rates), {
      priorDocs: [applyManualFx(twdBuys2024(), rates)],
    })
    const mo = summary.plusvalias?.rows.find((r) => r.symbol === 'MO')
    expect(mo).toMatchObject({ hasMissingFx: false, usesManualFx: true })
    expect(mo?.saleProceedsEur).toBeCloseTo((1000 - 1) / 36, 6)
    expect(mo?.acquisitionCostEur).toBeCloseTo((800 + 1) / 32, 6)
  })
})
