/**
 * Tipos de cambio introducidos a mano por el usuario.
 *
 * El histórico del BCE no cubre todas las divisas (p. ej. TWD o CNH) ni las
 * fechas posteriores a la última actualización. Esos importes llegan del
 * parser con `fxRate = 0` y `eur = 0` (`isFxMissing`) y quedan fuera de los
 * totales. Aquí el usuario puede dar el tipo de cada (divisa, fecha), con el
 * convenio del BCE: cuántas unidades de la divisa vale 1 euro.
 *
 * Decisiones:
 * - Un tipo es un dato de mercado de una fecha, no de una sesión: se guarda
 *   una sola lista para toda la app y sirve también para las compras de años
 *   anteriores que usa el FIFO.
 * - Se aplica justo antes del motor de reglas (`applyManualFx`) sobre una
 *   copia de los documentos; los extractos guardados no cambian. Cada importe
 *   convertido así lleva `fxManual: true` para que la UI y los CSV lo señalen.
 * - Solo rellena importes SIN tipo: nunca sustituye un tipo del BCE o de IBKR.
 *
 * Módulo puro y sin el histórico BCE: lo importa el store de forma estática.
 */

import {
  type CurrencyCode,
  type IsoDate,
  isFxMissing,
  type Money,
  type ParserWarning,
  type StatementDocument,
  type StatementEvent,
  type TradeEvent,
} from '../parser/types'

export interface ManualFxRate {
  currency: CurrencyCode
  /** Fecha del tipo: la del importe sin convertir (`Money.fxDate`). */
  date: IsoDate
  /** Unidades de la divisa por 1 euro, como publica el BCE (1 EUR = X divisa). */
  unitsPerEur: number
  /** Cuándo lo introdujo el usuario (ISO 8601). */
  enteredAt: string
}

/** Código del aviso que deja `applyManualFx` en el documento. */
export const MANUAL_FX_WARNING_CODE = 'fx-manual-applied'

const PARSER_FX_CODES = new Set(['fx-rate-missing', 'fx-currency-unsupported'])
const CURRENCY_RE = /^[A-Z]{3}$/
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function manualFxKey(currency: string, date: string): string {
  return `${currency}|${date}`
}

export function isValidUnitsPerEur(n: number): boolean {
  return Number.isFinite(n) && n > 0 && n < 1e9
}

export function isValidManualFxRate(r: ManualFxRate): boolean {
  return (
    CURRENCY_RE.test(r.currency) &&
    r.currency !== 'EUR' &&
    ISO_DATE_RE.test(r.date) &&
    isValidUnitsPerEur(r.unitsPerEur)
  )
}

/**
 * Lee un número escrito a la española o a la inglesa: «32,95», «32.95»,
 * «1.234,5». Devuelve `null` si no es un tipo válido (positivo y finito).
 */
export function parseUnitsPerEur(text: string): number | null {
  let t = text.trim().replace(/\s/g, '')
  if (t === '') return null
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(t)) return null
  const n = Number.parseFloat(t)
  return isValidUnitsPerEur(n) ? n : null
}

function isMoney(v: unknown): v is Money {
  if (typeof v !== 'object' || v === null) return false
  const m = v as Record<string, unknown>
  return (
    typeof m.amount === 'number' &&
    typeof m.currency === 'string' &&
    typeof m.eur === 'number' &&
    typeof m.fxRate === 'number' &&
    typeof m.fxDate === 'string'
  )
}

/** Importes del evento (los `Money` cuelgan siempre del primer nivel). */
function moneyFields(e: StatementEvent): [string, Money][] {
  return Object.entries(e).filter((entry): entry is [string, Money] => isMoney(entry[1]))
}

/**
 * Convierte con los tipos manuales los importes sin tipo del documento.
 * Devuelve el mismo objeto si no hay nada que convertir. Ajusta los avisos de
 * divisa del parser (los quita si ya no queda nada sin tipo en esa divisa) y
 * añade uno informativo con lo convertido a mano.
 */
export function applyManualFx<T extends StatementDocument>(
  doc: T,
  rates: readonly ManualFxRate[],
): T {
  if (rates.length === 0) return doc
  const byKey = new Map(rates.map((r) => [manualFxKey(r.currency, r.date), r]))
  const applied = new Map<string, number>()
  const stillMissing = new Map<string, number>()
  let changed = false

  const events = doc.events.map((e) => {
    let patched: Record<string, unknown> | null = null
    const appliedHere = new Set<string>()
    const missingHere = new Set<string>()
    for (const [field, money] of moneyFields(e)) {
      if (!isFxMissing(money)) continue
      const rate = byKey.get(manualFxKey(money.currency, money.fxDate))
      if (!rate) {
        missingHere.add(money.currency)
        continue
      }
      const fxRate = 1 / rate.unitsPerEur
      patched ??= { ...e }
      patched[field] = { ...money, fxRate, eur: money.amount * fxRate, fxManual: true }
      appliedHere.add(money.currency)
    }
    for (const c of appliedHere) applied.set(c, (applied.get(c) ?? 0) + 1)
    for (const c of missingHere) stillMissing.set(c, (stillMissing.get(c) ?? 0) + 1)
    if (!patched) return e
    changed = true
    return patched as unknown as StatementEvent
  })
  if (!changed) return doc

  const warnings: ParserWarning[] = doc.warnings.flatMap((w) => {
    if (!PARSER_FX_CODES.has(w.code)) return [w]
    // El parser empieza estos mensajes por «XXX:» (ver `emitFxWarnings`).
    const currency = /^([A-Z]{3}):/.exec(w.message)?.[1]
    if (!currency || !applied.has(currency)) return [w]
    const left = stillMissing.get(currency) ?? 0
    if (left === 0) return []
    return [
      {
        ...w,
        message: `${w.message} Ya has introducido a mano parte de los tipos: quedan ${left} movimiento(s) sin convertir.`,
      },
    ]
  })
  const detail = [...applied]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([c, n]) => `${n} en ${c}`)
    .join(', ')
  warnings.push({
    severity: 'info',
    code: MANUAL_FX_WARNING_CODE,
    message: `Movimientos convertidos a euros con tipos de cambio introducidos a mano: ${detail}. Esos tipos no vienen del BCE: guarda de dónde sacaste cada uno por si Hacienda lo pide.`,
  })

  return { ...doc, events, warnings }
}

/** Claves (divisa, fecha) de los importes sin tipo de los documentos. */
export function missingFxKeys(docs: readonly (StatementDocument | null)[]): Set<string> {
  const keys = new Set<string>()
  for (const doc of docs) {
    for (const e of doc?.events ?? []) {
      for (const [, money] of moneyFields(e)) {
        if (isFxMissing(money)) keys.add(manualFxKey(money.currency, money.fxDate))
      }
    }
  }
  return keys
}

/**
 * Añade a `current` los tipos de `incoming` que no tiene. Si los dos traen la
 * misma (divisa, fecha), gana el de `current`: es el que el usuario tiene a la
 * vista y puede haber corregido después del backup.
 */
export function mergeManualFxRates(
  current: readonly ManualFxRate[],
  incoming: readonly ManualFxRate[],
): ManualFxRate[] {
  const keys = new Set(current.map((r) => manualFxKey(r.currency, r.date)))
  const added = incoming.filter(
    (r) => isValidManualFxRate(r) && !keys.has(manualFxKey(r.currency, r.date)),
  )
  return [...current, ...added]
}

// ---------------------------------------------------------------------------
// Qué tipos hacen falta para el ejercicio
// ---------------------------------------------------------------------------

export type FxUseKind = 'venta' | 'compra' | 'custodia' | 'adr' | 'interes'

export interface FxUse {
  eventId: string
  kind: FxUseKind
  /** Texto para identificar el movimiento: valor o descripción del extracto. */
  label: string
  /** Importe en la divisa (valor absoluto). */
  amount: number
}

export interface FxToEnter {
  currency: CurrencyCode
  date: IsoDate
  uses: FxUse[]
  /** Suma de los importes afectados, en la divisa. */
  totalAmount: number
  /** Tipo ya introducido para esta (divisa, fecha), si lo hay. */
  rate?: ManualFxRate
}

function instrumentKey(t: TradeEvent): string {
  return t.instrument.isin ?? `SYM:${t.instrument.symbol}`
}

function yearOf(date: string): number {
  return Number.parseInt(date.slice(0, 4), 10)
}

function describe(e: StatementEvent): string {
  const raw = e.provenance.raw ?? {}
  return raw['Descripción'] ?? raw.Description ?? ''
}

/**
 * Importes sin tipo del BCE que cambian el resumen del ejercicio `taxYear`:
 * comisiones de custodia y de ADR e intereses del ejercicio, las ventas del
 * ejercicio y las compras (de este extracto o de años anteriores) de los
 * valores vendidos, que forman su coste en el FIFO. Agrupados por (divisa,
 * fecha), con el tipo ya introducido si lo hay.
 */
export function collectFxToEnter(
  current: StatementDocument | null,
  prior: readonly StatementDocument[],
  taxYear: number,
  rates: readonly ManualFxRate[],
): FxToEnter[] {
  if (!current) return []
  const byKey = new Map(rates.map((r) => [manualFxKey(r.currency, r.date), r]))
  const groups = new Map<string, FxToEnter>()

  function add(money: Money, use: Omit<FxUse, 'amount'>): void {
    if (!isFxMissing(money)) return
    const key = manualFxKey(money.currency, money.fxDate)
    const g =
      groups.get(key) ??
      ({
        currency: money.currency,
        date: money.fxDate,
        uses: [],
        totalAmount: 0,
        rate: byKey.get(key),
      } satisfies FxToEnter)
    const amount = Math.abs(money.amount)
    const existing = g.uses.find((u) => u.eventId === use.eventId)
    if (existing) existing.amount += amount
    else g.uses.push({ ...use, amount })
    g.totalAmount += amount
    groups.set(key, g)
  }

  // Ventas del ejercicio: fecha de la última venta de cada valor.
  const lastSale = new Map<string, string>()
  for (const e of current.events) {
    if (e.kind !== 'trade' || e.side !== 'sell' || yearOf(e.date) !== taxYear) continue
    const k = instrumentKey(e)
    const prev = lastSale.get(k)
    if (!prev || e.date > prev) lastSale.set(k, e.date)
  }

  for (const e of current.events) {
    const inYear = yearOf(e.date) === taxYear
    if (e.kind === 'fee' && inYear && (e.feeType === 'custody' || e.feeType === 'adr-fee')) {
      add(e.amount, {
        eventId: e.id,
        kind: e.feeType === 'custody' ? 'custodia' : 'adr',
        label: e.instrument?.symbol ? `${e.instrument.symbol} · ${describe(e)}` : describe(e),
      })
    } else if (e.kind === 'interest' && inYear) {
      add(e.gross, { eventId: e.id, kind: 'interes', label: describe(e) })
    }
  }

  for (const doc of [...prior, current]) {
    for (const e of doc.events) {
      if (e.kind !== 'trade') continue
      const until = lastSale.get(instrumentKey(e))
      if (!until) continue
      const isSale = e.side === 'sell' && yearOf(e.date) === taxYear && doc === current
      const isBasis = e.side === 'buy' && e.date <= until
      if (!isSale && !isBasis) continue
      const use = {
        eventId: e.id,
        kind: isSale ? ('venta' as const) : ('compra' as const),
        label: `${e.instrument.symbol} · ${e.quantity} títulos`,
      }
      add(e.gross, use)
      add(e.commission, use)
    }
  }

  return [...groups.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.currency.localeCompare(b.currency),
  )
}
