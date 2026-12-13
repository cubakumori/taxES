/**
 * Motor FIFO de plusvalías y minusvalías patrimoniales para la base del ahorro
 * del IRPF. Cubre la transmisión de valores negociados (acciones y ETFs).
 *
 * Criterio fiscal aplicado:
 * - **FIFO por ISIN** (art. 37.2 LIRPF): se consideran vendidas primero las
 *   más antiguas. Agregamos todos los extractos IBKR del usuario (mismo
 *   `accountId`) para construir el histórico de lotes; las ventas del ejercicio
 *   reportado consumen de ese histórico en orden cronológico.
 * - **Valor de adquisición** = precio de compra + comisión de compra,
 *   prorrateado por acción al calcular el consumo de un lote.
 * - **Valor de transmisión** = precio de venta − comisión de venta.
 * - **Return of Capital**: reduce el valor de adquisición prorrateando la
 *   devolución entre los lotes abiertos de ese ISIN proporcionalmente a las
 *   acciones remanentes. Si no hay lotes abiertos se ignora (el fiscal estricto
 *   pediría afectar al siguiente buy, caso raro).
 *
 * Fuera de alcance v1 (solo aviso, sin ajuste automático):
 * - **Regla anti-elusión 2m/1a** (art. 33.5.f y g LIRPF): pérdida habiendo
 *   adquirido valores homogéneos en la ventana anterior o posterior → la
 *   pérdida se difiere. Detectamos el patrón (ver `detectAntiElusion`) y
 *   flagueamos la fila para revisión del usuario, pero NO posponemos el importe.
 * - **Acciones corporativas** (splits, spinoffs, fusiones): cambian qty y base
 *   de coste. Fuera de alcance v1; el motor avisa al usuario si detecta ROC
 *   (muchas CAs vienen acompañadas de ajustes ROC).
 *
 * Datos faltantes:
 * - `hasIncompleteBasis`: si una venta consume más acciones de las registradas
 *   en los extractos cargados, usamos 0 como coste faltante y flagueamos la
 *   fila. El usuario debería cargar extractos anteriores o entrar cost basis
 *   manualmente.
 * - `hasMissingFx`: si la venta o alguna de sus compras no tiene tipo de cambio
 *   a euros, el resultado no se puede calcular. La fila se emite marcada y se
 *   EXCLUYE de los totales — usar el `eur = 0` del importe sin tipo convertiría
 *   una ganancia real en una pérdida ficticia (o inflaría la ganancia).
 */

import {
  type DividendEvent,
  type Instrument,
  isFxMissing,
  type IsoDate,
  type ParserWarning,
  type StatementDocument,
  type TradeEvent,
} from '../parser/types'
import type { IrpfGainLossRow, IrpfGainLossSummary } from './types'

export const FIFO_ENGINE_VERSION = 'FIFO_v0.2.0'

/** Lote abierto en la cola FIFO de un ISIN. */
interface Lot {
  date: IsoDate
  quantityRemaining: number
  /** Coste prorrateado por acción, en EUR. Puede reducirse por ROC posterior. */
  costPerUnitEur: number
  /** La compra no pudo convertirse a euros: `costPerUnitEur` no es fiable. */
  fxMissing: boolean
  /** La compra se convirtió con un tipo de cambio introducido a mano. */
  fxManual: boolean
}

/** Evento ordenable: trades y ROC dividends. */
type FifoEvent =
  | { kind: 'buy' | 'sell'; trade: TradeEvent }
  | { kind: 'roc'; dividend: DividendEvent }

interface InstrumentSlot {
  instrument: Instrument
  lots: Lot[]
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
/** Ignora imprecisiones sub-céntimo y de coma flotante en cantidades. */
const ROUNDING_GUARD = 1e-6

function instrumentKey(inst: Instrument): string {
  return inst.isin ?? `SYM:${inst.symbol}`
}

function tradeFxMissing(t: TradeEvent): boolean {
  return isFxMissing(t.gross) || isFxMissing(t.commission)
}

function tradeFxManual(t: TradeEvent): boolean {
  return t.gross.fxManual === true || t.commission.fxManual === true
}

/** Desplaza una fecha ISO válida `months` meses (admite negativos). */
function addMonths(date: IsoDate, months: number): IsoDate {
  const [y, m, d] = date.split('-').map((s) => Number.parseInt(s, 10))
  const dt = new Date(Date.UTC(y, m - 1 + months, d))
  return dt.toISOString().slice(0, 10)
}

type AntiElusionReason = 'held-from-window' | 'rebought-after'

interface AntiElusionResult {
  /** Meses de la ventana aplicada a cada lado de la venta (2 o 12). */
  windowMonths: number
  reasons: AntiElusionReason[]
}

/**
 * Detecta el supuesto de la regla anti-elusión para una venta con pérdida.
 *
 * La norma difiere la pérdida cuando se han adquirido valores homogéneos
 * dentro de la ventana anterior O posterior a la venta (2 meses en mercado
 * regulado; 1 año en el resto — aquí aproximado por ISIN español / no español,
 * que peca de conservador para valores de la UE). Se comprueban dos cosas:
 *
 * - **Recompra posterior** (`rebought-after`): hay alguna compra del mismo
 *   valor después de la venta y dentro de la ventana. Es el caso típico
 *   («vendo en diciembre para aflorar la pérdida y recompro en enero»). Usa
 *   `allBuyDates`, que incluye las compras que el bucle cronológico aún no ha
 *   procesado.
 * - **Compra previa que sigue en cartera** (`held-from-window`): tras la
 *   venta queda algún lote comprado dentro de la ventana anterior. Mirar los
 *   lotes que QUEDAN —y no cualquier compra previa— evita marcar la venta
 *   íntegra de una posición sin recompra, donde no hay nada que diferir.
 *
 * Llamar DESPUÉS de consumir los lotes de la venta.
 */
function detectAntiElusion(
  saleDate: IsoDate,
  isin: string | undefined,
  remainingLots: readonly Lot[],
  allBuyDates: readonly IsoDate[],
): AntiElusionResult {
  const windowMonths = isin?.startsWith('ES') ? 2 : 12
  const reasons: AntiElusionReason[] = []
  if (!ISO_DATE.test(saleDate)) return { windowMonths, reasons }

  const windowStart = addMonths(saleDate, -windowMonths)
  const windowEnd = addMonths(saleDate, windowMonths)

  const heldFromWindow = remainingLots.some(
    (lot) =>
      lot.quantityRemaining > ROUNDING_GUARD &&
      lot.date >= windowStart &&
      lot.date <= saleDate,
  )
  if (heldFromWindow) reasons.push('held-from-window')

  const reboughtAfter = allBuyDates.some((d) => d > saleDate && d <= windowEnd)
  if (reboughtAfter) reasons.push('rebought-after')

  return { windowMonths, reasons }
}

function collectFifoEvents(
  docs: readonly StatementDocument[],
): FifoEvent[] {
  const events: FifoEvent[] = []
  for (const doc of docs) {
    for (const e of doc.events) {
      if (e.kind === 'trade') {
        events.push({ kind: e.side, trade: e })
      } else if (e.kind === 'dividend' && e.subtype === 'return-of-capital') {
        events.push({ kind: 'roc', dividend: e })
      }
    }
  }
  // Orden cronológico. Desempate: trades antes que ROC (así el ROC aplica a
  // los lotes ya existentes), y buys antes que sells del mismo día (evita que
  // un sell consuma un lote que acaba de abrirse con otra compra del mismo
  // día pero posterior por timestamp que hemos truncado a fecha).
  const kindRank: Record<FifoEvent['kind'], number> = {
    buy: 0,
    sell: 1,
    roc: 2,
  }
  events.sort((a, b) => {
    const dateA = a.kind === 'roc' ? a.dividend.date : a.trade.date
    const dateB = b.kind === 'roc' ? b.dividend.date : b.trade.date
    if (dateA !== dateB) return dateA.localeCompare(dateB)
    return kindRank[a.kind] - kindRank[b.kind]
  })
  return events
}

// ---------------------------------------------------------------------------
// Motor principal
// ---------------------------------------------------------------------------

export interface FifoResult {
  summary: IrpfGainLossSummary
  notices: ParserWarning[]
}

/**
 * @param docs Extractos de la misma cuenta, en cualquier orden. Los de
 *   ejercicios anteriores a `taxYear` aportan base de coste; los posteriores
 *   solo sirven para detectar recompras tras una venta con pérdida.
 * @param taxYear Ejercicio declarable: únicamente sus ventas generan filas.
 */
export function computeFifoGains(
  docs: readonly StatementDocument[],
  taxYear: number,
): FifoResult {
  const slots = new Map<string, InstrumentSlot>()
  const rows: IrpfGainLossRow[] = []
  const notices: ParserWarning[] = []
  const missingFxSales: string[] = []

  const events = collectFifoEvents(docs)

  // Todas las fechas de compra por valor, conocidas de antemano: la detección
  // anti-elusión necesita ver las recompras POSTERIORES a cada venta, que el
  // bucle cronológico de abajo todavía no habrá procesado.
  const allBuyDates = new Map<string, IsoDate[]>()
  for (const ev of events) {
    if (ev.kind !== 'buy' || ev.trade.quantity <= 0) continue
    const key = instrumentKey(ev.trade.instrument)
    const dates = allBuyDates.get(key) ?? []
    dates.push(ev.trade.date)
    allBuyDates.set(key, dates)
  }

  for (const ev of events) {
    if (ev.kind === 'buy') {
      const t = ev.trade
      if (t.quantity <= 0) continue
      const key = instrumentKey(t.instrument)
      const slot =
        slots.get(key) ??
        ({
          instrument: t.instrument,
          lots: [],
        } as InstrumentSlot)
      const totalCostEur = t.gross.eur + t.commission.eur
      slot.lots.push({
        date: t.date,
        quantityRemaining: t.quantity,
        costPerUnitEur: totalCostEur / t.quantity,
        fxMissing: tradeFxMissing(t),
        fxManual: tradeFxManual(t),
      })
      // Mantenemos el instrumento más enriquecido (por si el primer buy vino
      // sin ISIN pero un buy posterior sí lo trae tras el merge).
      if (!slot.instrument.isin && t.instrument.isin) {
        slot.instrument = t.instrument
      }
      slots.set(key, slot)
      continue
    }

    if (ev.kind === 'roc') {
      const d = ev.dividend
      const key = instrumentKey(d.instrument)
      const slot = slots.get(key)
      if (!slot) continue // ROC sin lotes abiertos: nos lo saltamos (info trivial)
      const totalRemaining = slot.lots.reduce(
        (s, l) => s + l.quantityRemaining,
        0,
      )
      if (totalRemaining <= 0) continue
      const reductionPerShare = d.gross.eur / totalRemaining
      for (const lot of slot.lots) {
        lot.costPerUnitEur = Math.max(
          0,
          lot.costPerUnitEur - reductionPerShare,
        )
      }
      continue
    }

    // SELL
    const t = ev.trade
    if (t.quantity <= 0) continue
    const key = instrumentKey(t.instrument)
    const slot = slots.get(key)
    const saleYear = Number.parseInt(t.date.slice(0, 4), 10)
    const saleProceedsEur = t.gross.eur - t.commission.eur

    let remainingToSell = t.quantity
    let acquisitionCostEur = 0
    let hasIncompleteBasis = false
    let hasMissingFx = tradeFxMissing(t)
    let usesManualFx = tradeFxManual(t)
    let acquisitionFrom: IsoDate | undefined
    let acquisitionTo: IsoDate | undefined

    if (slot) {
      while (remainingToSell > ROUNDING_GUARD && slot.lots.length > 0) {
        const lot = slot.lots[0]
        const take = Math.min(lot.quantityRemaining, remainingToSell)
        acquisitionCostEur += take * lot.costPerUnitEur
        if (lot.fxMissing) hasMissingFx = true
        if (lot.fxManual) usesManualFx = true
        if (!acquisitionFrom || lot.date < acquisitionFrom) {
          acquisitionFrom = lot.date
        }
        if (!acquisitionTo || lot.date > acquisitionTo) {
          acquisitionTo = lot.date
        }
        lot.quantityRemaining -= take
        remainingToSell -= take
        if (lot.quantityRemaining <= ROUNDING_GUARD) slot.lots.shift()
      }
    }

    if (remainingToSell > ROUNDING_GUARD) {
      hasIncompleteBasis = true
    }

    // Solo emitimos notices y filas del ejercicio declarable: una venta de
    // otro ejercicio que dispare base incompleta o anti-elusión NO es
    // accionable para esta declaración (pertenece a la del año en que se
    // realizó).
    if (saleYear !== taxYear) continue

    const inst = slot?.instrument ?? t.instrument

    if (hasMissingFx) {
      // Sin tipo de cambio no hay resultado: ni ganancia, ni pérdida, ni
      // anti-elusión evaluable. La fila se lista para que el usuario la vea,
      // con importes a 0 que la UI no muestra, y queda fuera de los totales.
      missingFxSales.push(`${inst.symbol} (${t.date})`)
      rows.push({
        saleDate: t.date,
        symbol: inst.symbol,
        isin: inst.isin,
        name: inst.name,
        countryOfIssuer:
          inst.countryOfIssuer ?? (inst.isin ? inst.isin.slice(0, 2) : undefined),
        quantity: t.quantity,
        saleProceedsEur: 0,
        acquisitionCostEur: 0,
        gainLossEur: 0,
        acquisitionFrom,
        acquisitionTo,
        hasIncompleteBasis,
        antiElusionFlag: false,
        hasMissingFx: true,
        usesManualFx,
      })
      continue
    }

    if (hasIncompleteBasis) {
      notices.push({
        severity: 'warn',
        code: 'fifo-incomplete-basis',
        message: `Venta de ${t.instrument.symbol} el ${t.date}: faltan ${remainingToSell.toFixed(2)} acciones de base de coste (no hay compras previas suficientes en los extractos cargados). Coste faltante tratado como 0 €; revisa manualmente.`,
        eventId: t.id,
      })
    }

    const gainLossEur = saleProceedsEur - acquisitionCostEur

    const antiElusion =
      gainLossEur < -ROUNDING_GUARD
        ? detectAntiElusion(
            t.date,
            inst.isin,
            slot?.lots ?? [],
            allBuyDates.get(key) ?? [],
          )
        : null
    const antiElusionFlag = antiElusion !== null && antiElusion.reasons.length > 0

    if (antiElusion && antiElusionFlag) {
      const short = antiElusion.windowMonths === 2
      const after = short ? 'los 2 meses posteriores' : 'el año posterior'
      const before = short ? 'los 2 meses anteriores' : 'el año anterior'
      const why = antiElusion.reasons
        .map((r) =>
          r === 'rebought-after'
            ? `hay una recompra del mismo valor en ${after} a la venta`
            : `siguen en cartera títulos del mismo valor comprados en ${before}`,
        )
        .join(' y ')
      notices.push({
        severity: 'warn',
        code: 'fifo-anti-elusion',
        message: `Posible regla anti-elusión en ${inst.symbol} (${t.date}): pérdida en una venta y ${why}. La AEAT difiere la pérdida hasta que se transmitan esos títulos. Revisa con un asesor; el motor NO aplica el diferimiento automáticamente.`,
        eventId: t.id,
      })
    }

    rows.push({
      saleDate: t.date,
      symbol: inst.symbol,
      isin: inst.isin,
      name: inst.name,
      countryOfIssuer:
        inst.countryOfIssuer ?? (inst.isin ? inst.isin.slice(0, 2) : undefined),
      quantity: t.quantity,
      saleProceedsEur,
      acquisitionCostEur,
      gainLossEur,
      acquisitionFrom,
      acquisitionTo,
      hasIncompleteBasis,
      antiElusionFlag,
      hasMissingFx: false,
      usesManualFx,
    })
  }

  // Ordenar filas por fecha de venta asc.
  rows.sort(
    (a, b) =>
      a.saleDate.localeCompare(b.saleDate) ||
      a.symbol.localeCompare(b.symbol),
  )

  // Los totales solo suman filas con resultado calculable.
  const computable = rows.filter((r) => !r.hasMissingFx)
  const totalValorTransmisionEur = computable.reduce(
    (s, r) => s + r.saleProceedsEur,
    0,
  )
  const totalValorAdquisicionEur = computable.reduce(
    (s, r) => s + r.acquisitionCostEur,
    0,
  )
  const totalGananciasEur = computable
    .filter((r) => r.gainLossEur > 0)
    .reduce((s, r) => s + r.gainLossEur, 0)
  const totalPerdidasEur = computable
    .filter((r) => r.gainLossEur < 0)
    .reduce((s, r) => s + Math.abs(r.gainLossEur), 0)
  const netoEur = totalGananciasEur - totalPerdidasEur

  if (missingFxSales.length > 0) {
    const shown = missingFxSales.slice(0, 5).join(', ')
    const more =
      missingFxSales.length > 5 ? ` y ${missingFxSales.length - 5} más` : ''
    notices.push({
      severity: 'error',
      code: 'fifo-fx-missing',
      message: `${missingFxSales.length} venta(s) sin tipo de cambio a euros: ${shown}${more}. No se puede calcular su resultado y NO están incluidas en los totales de plusvalías, que por tanto están incompletos. Introduce el tipo oficial de cada fecha (venta y compras) en «Tipos de cambio que faltan», en el resumen, y se calcularán.`,
    })
  }

  // Aviso informativo sobre acciones corporativas fuera de scope.
  if (rows.length > 0) {
    notices.push({
      severity: 'info',
      code: 'fifo-corporate-actions-oos',
      message:
        'El cálculo FIFO NO contempla acciones corporativas (splits, spinoffs, fusiones). Si tu broker ejecutó alguna, revisa que las cantidades y fechas sean coherentes; puede hacer falta ajuste manual.',
    })
  }

  const summary: IrpfGainLossSummary = {
    label:
      'Ganancias y pérdidas patrimoniales por transmisión de valores negociados',
    casillaNote:
      'Renta Web — "Ganancias y pérdidas patrimoniales derivadas de la transmisión de acciones admitidas a negociación" (apartado F2). La casilla concreta cambia por ejercicio; consulta el Manual Práctico AEAT del año declarado.',
    totalValorTransmisionEur,
    totalValorAdquisicionEur,
    totalGananciasEur,
    totalPerdidasEur,
    netoEur,
    rowsExcludedMissingFx: missingFxSales.length,
    rows,
  }

  return { summary, notices }
}
