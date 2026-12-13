import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_STATEMENT_WITH_FEES_2025,
  ACTIVITY_STATEMENT_WITH_INTEREST_2025,
  ACTIVITY_STATEMENT_WITH_INTEREST_EN_2025,
  DIVIDEND_REPORT_BASIC_2025,
} from '../__fixtures__'
import { getBceRateToEur } from '../fx/bce'
import { parseIbkrActivityStatement } from '../parser/ibkr/activity-statement'
import { parseIbkrDividendReport } from '../parser/ibkr/dividend-report'
import { mergeIbkrStatements } from '../parser/merge'
import type { InterestEvent, StatementDocument } from '../parser/types'
import { applyRules } from './engines'
import { computeIntereses } from './intereses'

const usdRate = getBceRateToEur('USD', '2025-03-04')!.rate

function interestDoc(): StatementDocument {
  return parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_INTEREST_2025)
}

describe('parser — sección de intereses', () => {
  it('emite un InterestEvent por cada interés cobrado e ignora los totales', () => {
    const events = interestDoc().events.filter((e): e is InterestEvent => e.kind === 'interest')
    expect(events.map((e) => [e.date, e.gross.currency, e.gross.amount])).toEqual([
      ['2025-02-04', 'EUR', 1.23],
      ['2025-03-04', 'USD', 2.5],
      ['2025-04-03', 'CNH', 10],
      ['2026-01-05', 'EUR', 0.8],
    ])
    expect(events.every((e) => e.source === 'cash-account')).toBe(true)
    expect(events[0]?.provenance).toMatchObject({ section: 'Interés', rowIndex: 0 })
  })

  it('emite los intereses pagados como coste de financiación', () => {
    const costs = interestDoc().events.filter((e) => e.kind === 'fee')
    expect(costs).toHaveLength(1)
    expect(costs[0]).toMatchObject({
      feeType: 'financing',
      date: '2025-05-05',
      amount: { amount: -0.5, currency: 'EUR' },
      provenance: { section: 'Interés' },
    })
  })

  it('avisa de las retenciones sobre intereses sin convertirlas en eventos', () => {
    const doc = interestDoc()
    const w = doc.warnings.find((x) => x.code === 'interest-withholding')
    expect(w?.severity).toBe('warn')
    expect(w?.message).toContain('0.25 USD en 1')
    expect(doc.events.some((e) => e.kind === 'withholding')).toBe(false)
  })

  it('no avisa de retenciones sobre intereses si solo hay retenciones de dividendos', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_FEES_2025)
    expect(doc.warnings.some((x) => x.code === 'interest-withholding')).toBe(false)
  })

  it('lee también la sección con los nombres en inglés', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_INTEREST_EN_2025)
    const events = doc.events.filter((e) => e.kind === 'interest')
    expect(events).toHaveLength(1)
    expect(events[0]?.provenance.section).toBe('Interest')
  })

  it('el merge con el DividendReport conserva los intereses', () => {
    const merged = mergeIbkrStatements(
      parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025),
      interestDoc(),
    )!
    expect(merged.events.filter((e) => e.kind === 'interest')).toHaveLength(4)
  })
})

describe('computeIntereses', () => {
  const { intereses, notices } = computeIntereses(interestDoc(), 2025)

  it('suma en la casilla 0027 los intereses del ejercicio con tipo de cambio', () => {
    expect(intereses?.casilla).toBe('0027')
    expect(intereses?.ingresosIntegros).toBeCloseTo(1.23 + 2.5 * usdRate, 6)
    expect(intereses?.retenciones).toBe(0)
  })

  it('deja fuera los intereses sin tipo de cambio, agrupados por divisa', () => {
    expect(intereses?.rowsExcludedMissingFx).toBe(1)
    expect(intereses?.pendingFx).toEqual([{ currency: 'CNH', count: 1, amount: 10 }])
    const n = notices.find((x) => x.code === 'intereses-fx-missing')
    expect(n?.severity).toBe('warn')
    expect(n?.message).toContain('CNH')
  })

  it('cuenta y explica los intereses abonados fuera del ejercicio', () => {
    expect(intereses?.eventsOutsideYear).toBe(1)
    expect(intereses?.rows.every((r) => r.date.startsWith('2025'))).toBe(true)
    const n = notices.find((x) => x.code === 'intereses-fuera-ejercicio')
    expect(n?.message).toContain('diciembre de 2025, abonados en enero, quedan para 2026')
  })

  it('explica que los intereses pagados no son deducibles', () => {
    const n = notices.find((x) => x.code === 'intereses-pagados')
    expect(n?.severity).toBe('info')
    expect(n?.message).toContain('0,50 €')
  })

  it('traslada el aviso de retenciones sobre intereses', () => {
    expect(notices.some((x) => x.code === 'interest-withholding')).toBe(true)
  })

  it('cada fila es trazable hasta el extracto', () => {
    const usd = intereses?.rows.find((r) => r.currency === 'USD')
    expect(usd).toMatchObject({
      description: 'USD Credit Interest for Feb-2025',
      section: 'Interés',
      rowIndex: 1,
      hasMissingFx: false,
    })
    expect(usd?.eur).toBeCloseTo(2.5 * usdRate, 6)
  })

  it('devuelve undefined si el extracto no trae intereses', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    expect(computeIntereses(doc, 2025).intereses).toBeUndefined()
  })
})

describe('motor — intereses en el resumen', () => {
  it('incluye la casilla 0027 y no toca la doble imposición', () => {
    const merged = mergeIbkrStatements(
      parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025),
      interestDoc(),
    )!
    const withInterest = applyRules(merged)
    const without = applyRules(parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025))
    expect(withInterest.intereses?.ingresosIntegros).toBeCloseTo(1.23 + 2.5 * usdRate, 6)
    expect(withInterest.dobleImposicionInternacional.rendimientosEur).toBeCloseTo(
      without.dobleImposicionInternacional.rendimientosEur,
      6,
    )
    expect(withInterest.casillaDividendos).toEqual(without.casillaDividendos)
  })
})
