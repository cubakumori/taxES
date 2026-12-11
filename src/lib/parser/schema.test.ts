import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_STATEMENT_BASIC_2025,
  ACTIVITY_STATEMENT_WITH_BUYS_2024,
  ACTIVITY_STATEMENT_WITH_SELLS_2025,
  DIVIDEND_REPORT_BASIC_2025,
  DIVIDEND_REPORT_OUT_OF_YEAR,
} from '../__fixtures__'
import { parseIbkrActivityStatement } from './ibkr/activity-statement'
import { parseIbkrDividendReport } from './ibkr/dividend-report'
import { mergeIbkrStatements } from './merge'
import { validateStatementDocument } from './schema'
import type { StatementDocument } from './types'

/** Simula el viaje real de un documento exportado: a JSON y de vuelta. */
const roundTrip = (doc: StatementDocument): unknown => JSON.parse(JSON.stringify(doc))

const dividendDoc = (): StatementDocument => parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
const activityDoc = (): StatementDocument =>
  parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_SELLS_2025)

/** Devuelve una copia JSON del documento tras aplicarle una mutación. */
function broken(doc: StatementDocument, mutate: (d: any) => void): unknown {
  const copy = roundTrip(doc)
  mutate(copy)
  return copy
}

describe('validateStatementDocument — acepta todo lo que emiten los parsers', () => {
  it.each([
    ['DividendReport básico', () => parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)],
    ['DividendReport con evento fuera de año', () => parseIbkrDividendReport(DIVIDEND_REPORT_OUT_OF_YEAR)],
    ['Activity Statement básico', () => parseIbkrActivityStatement(ACTIVITY_STATEMENT_BASIC_2025)],
    ['Activity Statement con compras', () => parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_BUYS_2024)],
    ['Activity Statement con ventas', () => parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_SELLS_2025)],
    [
      'documento fusionado',
      () =>
        mergeIbkrStatements(
          parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025),
          parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_SELLS_2025),
        )!,
    ],
  ])('%s', (_label, build) => {
    const doc = build()
    expect(doc.events.length).toBeGreaterThan(0)
    const result = validateStatementDocument(roundTrip(doc))
    expect(result).toMatchObject({ ok: true })
  })

  it('conserva los campos que el esquema no conoce', () => {
    const data = broken(dividendDoc(), (d) => {
      d.campoFuturo = { a: 1 }
      d.events[0].otroCampoFuturo = 'x'
    })
    const result = validateStatementDocument(data)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect((result.doc as unknown as Record<string, unknown>).campoFuturo).toEqual({ a: 1 })
      expect((result.doc.events[0] as unknown as Record<string, unknown>).otroCampoFuturo).toBe('x')
    }
  })
})

describe('validateStatementDocument — rechaza documentos malformados', () => {
  const cases: Array<[string, () => unknown, RegExp]> = [
    ['no es un objeto', () => 'hola', /./],
    ['events no es un array', () => broken(dividendDoc(), (d) => (d.events = {})), /^events/],
    ['taxYear no numérico', () => broken(dividendDoc(), (d) => (d.taxYear = '2025')), /^taxYear/],
    ['falta accountInfo', () => broken(dividendDoc(), (d) => delete d.accountInfo), /^accountInfo/],
    ['evento con kind desconocido', () => broken(dividendDoc(), (d) => (d.events[0].kind = 'regalo')), /^events\[0\]/],
    ['evento sin fecha', () => broken(dividendDoc(), (d) => delete d.events[0].date), /^events\[0\]\.date/],
    ['dividendo sin gross', () => broken(dividendDoc(), (d) => delete d.events[0].gross), /^events\[0\]\.gross/],
    [
      'importe EUR como texto',
      () => broken(dividendDoc(), (d) => (d.events[0].gross.eur = '30,40')),
      /^events\[0\]\.gross\.eur/,
    ],
    [
      'dividendo sin instrumento',
      () => broken(dividendDoc(), (d) => delete d.events[0].instrument),
      /^events\[0\]\.instrument/,
    ],
    [
      'operación sin cantidad',
      () =>
        broken(activityDoc(), (d) => {
          const trade = d.events.find((e: { kind: string }) => e.kind === 'trade')
          delete trade.quantity
        }),
      /\.quantity/,
    ],
    [
      'operación con side inválido',
      () =>
        broken(activityDoc(), (d) => {
          const trade = d.events.find((e: { kind: string }) => e.kind === 'trade')
          trade.side = 'hold'
        }),
      /\.side/,
    ],
    ['aviso sin mensaje', () => broken(dividendDoc(), (d) => (d.warnings = [{ severity: 'info', code: 'x' }])), /^warnings\[0\]\.message/],
  ]

  it.each(cases)('%s', (_label, build, issueRe) => {
    const result = validateStatementDocument(build())
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.issue).toMatch(issueRe)
  })

  it('describe el problema en español', () => {
    const wrongType = validateStatementDocument(
      broken(dividendDoc(), (d) => (d.taxYear = '2025')),
    )
    expect(wrongType).toMatchObject({ ok: false })
    if (!wrongType.ok) expect(wrongType.issue).toMatch(/se esperaba número/)

    const unknownKind = validateStatementDocument(
      broken(dividendDoc(), (d) => (d.events[0].kind = 'regalo')),
    )
    if (!unknownKind.ok) {
      expect(unknownKind.issue).toBe('events[0].kind: tipo de evento no reconocido')
    }
    expect(unknownKind.ok).toBe(false)
  })
})
