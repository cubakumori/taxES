/**
 * Validación en tiempo de ejecución de un `StatementDocument`.
 *
 * Los tipos de `types.ts` solo existen en compilación. Un documento que llega
 * desde fuera del parser —una sesión JSON importada, en claro o descifrada—
 * es un `JSON.parse` de un archivo elegido por el usuario y puede tener
 * cualquier forma. Este esquema comprueba, evento a evento, los campos que
 * leen el merger, el motor de reglas, el FIFO y las vistas, de modo que un
 * archivo malformado se rechace al importar en vez de romper el cálculo (y
 * quedar además persistido como sesión activa).
 *
 * Criterios:
 * - `looseObject`: se conservan los campos desconocidos. Un export de una
 *   versión posterior con campos nuevos sigue importándose.
 * - Los `kind` de evento desconocidos SÍ se rechazan: el motor no sabría qué
 *   hacer con ellos.
 * - No se valida el formato de fechas ni de códigos de país/divisa: los
 *   consumidores los tratan como strings opacos.
 *
 * Al añadir un tipo de evento o un campo obligatorio en `types.ts`, hay que
 * reflejarlo aquí; el test `schema.test.ts` comprueba que todo lo que emiten
 * los parsers pasa la validación.
 */

import { z } from 'zod'
import { es } from 'zod/locales'
import type { StatementDocument } from './types'

const money = z.looseObject({
  amount: z.number(),
  currency: z.string(),
  eur: z.number(),
  fxRate: z.number(),
  fxDate: z.string(),
  fxManual: z.boolean().optional(),
})

const instrument = z.looseObject({
  symbol: z.string(),
  isin: z.string().optional(),
  name: z.string().optional(),
  assetClass: z.enum(['STK', 'ETF', 'BOND', 'FUND', 'OTHER']),
  countryOfIssuer: z.string().optional(),
})

const provenance = z.looseObject({
  source: z.enum(['ibkr-csv', 'ibkr-html']),
  section: z.string(),
  rowIndex: z.number(),
  raw: z.record(z.string(), z.string()),
})

const base = {
  id: z.string(),
  date: z.string(),
  provenance,
}

const dividendEvent = z.looseObject({
  ...base,
  kind: z.literal('dividend'),
  instrument,
  gross: money,
  countryOfSource: z.string(),
  subtype: z.enum(['cash', 'stock', 'payment-in-lieu', 'drip', 'return-of-capital']),
  withholdingId: z.string().optional(),
})

const withholdingEvent = z.looseObject({
  ...base,
  kind: z.literal('withholding'),
  instrument: instrument.optional(),
  amount: money,
  countryOfTax: z.string(),
  scope: z.enum(['foreign-source', 'spanish']),
  relatesTo: z.enum(['dividend', 'interest', 'coupon']),
  incomeEventId: z.string().optional(),
})

const withholdingRefundEvent = z.looseObject({
  ...base,
  kind: z.literal('withholding-refund'),
  instrument: instrument.optional(),
  amount: money,
  countryOfTax: z.string(),
  originalWithholdingId: z.string().optional(),
})

const interestEvent = z.looseObject({
  ...base,
  kind: z.literal('interest'),
  gross: money,
  source: z.enum(['cash-account', 'margin', 'bond-coupon', 'other']),
  instrument: instrument.optional(),
  countryOfSource: z.string().optional(),
  withholdingId: z.string().optional(),
})

const tradeEvent = z.looseObject({
  ...base,
  kind: z.literal('trade'),
  instrument,
  side: z.enum(['buy', 'sell']),
  quantity: z.number(),
  pricePerUnit: money,
  gross: money,
  commission: money,
  net: money,
  settlementDate: z.string().optional(),
})

const feeEvent = z.looseObject({
  ...base,
  kind: z.literal('fee'),
  instrument: instrument.optional(),
  amount: money,
  feeType: z.enum(['adr-fee', 'custody', 'financing', 'other']),
})

const fxConversionEvent = z.looseObject({
  ...base,
  kind: z.literal('fx-conversion'),
  from: money,
  to: money,
})

const cashTransactionEvent = z.looseObject({
  ...base,
  kind: z.literal('cash-transaction'),
  amount: money,
  txType: z.enum(['deposit', 'withdrawal', 'internal-transfer', 'adjustment', 'other']),
  description: z.string().optional(),
})

const statementEvent = z.discriminatedUnion(
  'kind',
  [
    dividendEvent,
    withholdingEvent,
    withholdingRefundEvent,
    interestEvent,
    tradeEvent,
    feeEvent,
    fxConversionEvent,
    cashTransactionEvent,
  ],
  { error: 'tipo de evento no reconocido' },
)

const parserWarning = z.looseObject({
  severity: z.enum(['info', 'warn', 'error']),
  code: z.string(),
  message: z.string(),
  eventId: z.string().optional(),
})

const sourceTotals = z.looseObject({
  dividendGrossEur: z.number().optional(),
  dividendCount: z.number().optional(),
  withholdingEur: z.number().optional(),
  withholdingCount: z.number().optional(),
})

export const statementDocumentSchema = z.looseObject({
  accountInfo: z.looseObject({
    // Forma parte de la clave de la sesión en IndexedDB y de su etiqueta.
    accountId: z.string().max(64).optional(),
    baseCurrency: z.string(),
    periodFrom: z.string(),
    periodTo: z.string(),
    broker: z.literal('IBKR'),
  }),
  taxYear: z.number().int().min(1990).max(2100),
  events: z.array(statementEvent),
  warnings: z.array(parserWarning),
  parsedAt: z.string(),
  parserVersion: z.string(),
  sourceTotals: sourceTotals.optional(),
})

// Garantía en compilación: lo que el esquema deja pasar es un StatementDocument.
// Si `types.ts` y este fichero divergen, esta asignación deja de compilar.
type SchemaOutput = z.infer<typeof statementDocumentSchema>
const _schemaMatchesType = (doc: SchemaOutput): StatementDocument => doc
void _schemaMatchesType

export type StatementDocumentValidation =
  | { ok: true; doc: StatementDocument }
  | { ok: false; issue: string }

/** Mensajes de zod en español, solo para esta validación (sin config global). */
const spanishErrors = es().localeError

/**
 * Valida un valor desconocido como `StatementDocument`. En caso de fallo
 * devuelve el primer problema encontrado en forma legible
 * (`events[12].gross.eur: …`) para poder mostrarlo al usuario.
 */
export function validateStatementDocument(data: unknown): StatementDocumentValidation {
  const result = statementDocumentSchema.safeParse(data, { error: spanishErrors })
  if (result.success) return { ok: true, doc: result.data }
  const first = result.error.issues[0]
  const path = first.path
    .map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`))
    .join('')
    .replace(/^\./, '')
  return { ok: false, issue: path ? `${path}: ${first.message}` : first.message }
}
