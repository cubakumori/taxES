/**
 * Gastos de administración y depósito de valores negociables (art. 26.1.a
 * LIRPF): los únicos gastos que se pueden restar de los rendimientos del
 * capital mobiliario de la base del ahorro.
 *
 * Criterio aplicado (Manual Práctico de Renta 2025, cap. 5, y ayuda de Renta
 * Web 2025, apartado 7.2.3.3):
 * - Son deducibles los importes que cobra la entidad financiera por el
 *   depósito o la administración de los valores. En el extracto de IBKR son
 *   las comisiones de la sección «Tarifas» que el parser clasifica como
 *   `custody`: se suman como gasto deducible.
 * - Las comisiones de ADR (`adr-fee`) las cobra el banco depositario del ADR
 *   por custodiar las acciones subyacentes. Encajan en la definición, pero es
 *   un punto interpretable: se listan aparte como «posible gasto deducible» y
 *   NO se suman.
 * - Ningún otro gasto es deducible (`financing`, `other`; tampoco las
 *   comisiones de compraventa, que ya forman parte de los valores de
 *   adquisición y transmisión del FIFO).
 * - Solo cuentan las comisiones fechadas dentro del ejercicio.
 *
 * Una comisión sin tipo de cambio a euros (`isFxMissing`) no tiene importe en
 * euros: queda fuera de los totales, contada y con aviso, igual que hace el
 * FIFO con `hasMissingFx`.
 *
 * Doble imposición: Renta Web pide el rendimiento NETO obtenido en el
 * extranjero (ayuda 8.7.3.1), así que los gastos de custodia de valores
 * extranjeros lo minoran. Los que no se pueden atribuir a un valor concreto
 * se tratan como extranjeros: reducir la renta extranjera solo puede bajar el
 * límite de la deducción, nunca inflarlo.
 */

import { type FeeEvent, isFxMissing, type StatementDocument } from '../parser/types'
import type {
  IrpfGastoAttribution,
  IrpfGastoGroup,
  IrpfGastoRow,
  IrpfGastosDeducibles,
  IrpfNotice,
  IrpfPendingFx,
} from './types'

export const GASTOS_CASILLA = '0037'

type DeductibleFee = FeeEvent & { feeType: 'custody' | 'adr-fee' }

export interface GastosResult {
  /** `undefined` si el documento no trae comisiones de custodia ni de ADR. */
  gastos?: IrpfGastosDeducibles
  notices: IrpfNotice[]
}

function isDeductibleCandidate(e: StatementDocument['events'][number]): e is DeductibleFee {
  return e.kind === 'fee' && (e.feeType === 'custody' || e.feeType === 'adr-fee')
}

/** Cambia el signo sin producir `-0` (que `toLocaleString` pinta como «-0»). */
function negate(n: number): number {
  return 0 - n
}

function toRow(e: DeductibleFee): IrpfGastoRow {
  const inst = e.instrument
  const country = inst?.countryOfIssuer ?? (inst?.isin ? inst.isin.slice(0, 2) : undefined)
  const attribution: IrpfGastoAttribution = !country
    ? 'unknown'
    : country === 'ES'
      ? 'spain'
      : 'foreign'
  const missing = isFxMissing(e.amount)
  return {
    eventId: e.id,
    date: e.date,
    feeType: e.feeType,
    description: e.provenance.raw['Descripción'] ?? e.provenance.raw.Description ?? '',
    symbol: inst?.symbol,
    isin: inst?.isin,
    country,
    attribution,
    currency: e.amount.currency,
    // El extracto anota la comisión en negativo (salida de caja); aquí se
    // expresa como coste en positivo. Una devolución queda en negativo.
    amount: negate(e.amount.amount),
    fxRate: missing ? 0 : e.amount.fxRate,
    eur: missing ? 0 : negate(e.amount.eur),
    hasMissingFx: missing,
    section: e.provenance.section,
    rowIndex: e.provenance.rowIndex,
  }
}

function buildGroup(rows: IrpfGastoRow[]): IrpfGastoGroup {
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.rowIndex - b.rowIndex)
  let total = 0
  const pending = new Map<string, IrpfPendingFx>()
  for (const r of rows) {
    if (!r.hasMissingFx) {
      total += r.eur
      continue
    }
    const p = pending.get(r.currency) ?? { currency: r.currency, count: 0, amount: 0 }
    p.count += 1
    p.amount += r.amount
    pending.set(r.currency, p)
  }
  return {
    // Más devoluciones que cargos no es un gasto negativo declarable.
    totalEur: Math.max(0, total),
    rows,
    rowsExcludedMissingFx: rows.filter((r) => r.hasMissingFx).length,
    pendingFx: [...pending.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
  }
}

function describePending(pending: readonly IrpfPendingFx[]): string {
  return pending
    .map((p) => `${p.amount.toFixed(2)} ${p.currency} en ${p.count} comisión(es)`)
    .join(', ')
}

/**
 * @param doc Extracto (normalmente ya fusionado) del ejercicio declarable.
 * @param taxYear Ejercicio: solo cuentan las comisiones fechadas en él.
 */
export function computeGastosAdministracionDeposito(
  doc: StatementDocument,
  taxYear: number,
): GastosResult {
  const custodyRows: IrpfGastoRow[] = []
  const adrRows: IrpfGastoRow[] = []
  let eventsOutsideYear = 0
  let candidates = 0

  for (const e of doc.events) {
    if (!isDeductibleCandidate(e)) continue
    candidates += 1
    if (Number.parseInt(e.date.slice(0, 4), 10) !== taxYear) {
      eventsOutsideYear += 1
      continue
    }
    if (e.feeType === 'custody') custodyRows.push(toRow(e))
    else adrRows.push(toRow(e))
  }

  if (candidates === 0) return { notices: [] }

  const custodia = buildGroup(custodyRows)
  const adr = buildGroup(adrRows)

  const foreignEur = custodia.rows
    .filter((r) => !r.hasMissingFx && r.attribution !== 'spain')
    .reduce((s, r) => s + r.eur, 0)
  const atribuidosExtranjeroEur = Math.min(custodia.totalEur, Math.max(0, foreignEur))

  const notices: IrpfNotice[] = []

  if (custodia.rowsExcludedMissingFx > 0) {
    notices.push({
      severity: 'warn',
      code: 'gastos-fx-missing',
      message: `${custodia.rowsExcludedMissingFx} comisión(es) de custodia sin tipo de cambio a euros (${describePending(custodia.pendingFx)}). NO están incluidas en los gastos de administración y depósito (casilla ${GASTOS_CASILLA}), que por tanto están incompletos. Convierte cada importe con el tipo de cambio oficial del día del cargo; si los añades a la casilla ${GASTOS_CASILLA} y son de valores extranjeros, réstalos también de los rendimientos netos del extranjero en la deducción por doble imposición.`,
    })
  }

  if (adr.rows.length > 0) {
    const pendingText =
      adr.rowsExcludedMissingFx > 0
        ? ` Además, ${adr.rowsExcludedMissingFx} sin tipo de cambio a euros (${describePending(adr.pendingFx)}).`
        : ''
    notices.push({
      severity: 'info',
      code: 'gastos-adr-posible',
      message: `Comisiones de ADR: ${adr.totalEur.toFixed(2)} € en ${adr.rows.length - adr.rowsExcludedMissingFx} comisión(es) con tipo de cambio.${pendingText} Las cobra el banco depositario del ADR y podrían considerarse gastos de administración y depósito, pero es un punto interpretable: NO se han sumado a la casilla ${GASTOS_CASILLA}. Posible gasto deducible; consulta con un asesor. Si decides deducirlas, réstalas también de los rendimientos netos del extranjero en la deducción por doble imposición.`,
    })
  }

  if (eventsOutsideYear > 0) {
    notices.push({
      severity: 'info',
      code: 'gastos-fuera-ejercicio',
      message: `${eventsOutsideYear} comisión(es) de custodia o ADR con fecha fuera del ejercicio ${taxYear} no se han tenido en cuenta. Si alguna corresponde a ${taxYear} aunque se cargase en otra fecha (p. ej. la custodia de diciembre cobrada en enero), revísalo con un asesor.`,
    })
  }

  return {
    gastos: {
      casilla: GASTOS_CASILLA,
      label: 'Gastos de administración y depósito de valores negociables',
      casillaNote: `Renta Web: en la ventana de alta de los dividendos (casilla 0029), campo «Gastos de administración y depósito de valores negociables». El programa los lleva a la casilla ${GASTOS_CASILLA} (numeración del modelo 100 del ejercicio 2025, Orden HAC/277/2026).`,
      custodia,
      adr,
      atribuidosExtranjeroEur,
      eventsOutsideYear,
    },
    notices,
  }
}
