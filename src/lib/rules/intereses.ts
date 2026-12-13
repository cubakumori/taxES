/**
 * Intereses de cuentas, depósitos y activos financieros en general (casilla
 * 0027 del modelo 100 de 2025): rendimientos del capital mobiliario por la
 * cesión a terceros de capitales propios (art. 25.2 LIRPF), base del ahorro.
 *
 * Criterio aplicado (ayuda de Renta Web 2025, apartado 7.2.3.1):
 * - Se suman en euros los intereses cobrados del ejercicio (`InterestEvent`):
 *   la remuneración del saldo de la cuenta y los cupones de bonos.
 * - Los intereses pagados (saldo deudor, margen, tipos negativos) no son
 *   deducibles: el parser los emite como `FeeEvent` de tipo `financing` y aquí
 *   solo se cuentan para explicarlo en un aviso.
 * - A los intereses de cuentas y depósitos no se les resta ningún gasto; los
 *   de custodia van en la ventana de los dividendos (`gastos.ts`).
 * - Imputación por la fecha de abono que da el extracto. La ley imputa los
 *   rendimientos del capital al ejercicio en que son exigibles (art. 14.1.a
 *   LIRPF); IBKR abona a primeros de mes los intereses del mes anterior, así
 *   que los de diciembre quedan para el ejercicio siguiente (con aviso).
 * - Retenciones: IBKR no practica retenciones españolas, así que la casilla
 *   lleva 0. Las retenciones en origen sobre intereses llegan como aviso del
 *   parser (`interest-withholding`) y no se suman.
 * - Los intereses no entran en la deducción por doble imposición: solo da
 *   derecho a ella la renta gravada en el extranjero.
 *
 * Un interés sin tipo de cambio a euros (`isFxMissing`) queda fuera del total,
 * contado y con aviso, igual que en el FIFO y en los gastos.
 */

import { type InterestEvent, isFxMissing, type StatementDocument } from '../parser/types'
import type { IrpfInteresRow, IrpfIntereses, IrpfNotice, IrpfPendingFx } from './types'

export const INTERESES_CASILLA = '0027'

export interface InteresesResult {
  /** `undefined` si el documento no trae intereses cobrados. */
  intereses?: IrpfIntereses
  notices: IrpfNotice[]
}

function toRow(e: InterestEvent): IrpfInteresRow {
  const raw = e.provenance.raw ?? {}
  return {
    eventId: e.id,
    date: e.date,
    description: raw['Descripción'] ?? raw.Description ?? '',
    source: e.source,
    currency: e.gross.currency,
    amount: e.gross.amount,
    fxRate: e.gross.fxRate,
    eur: e.gross.eur,
    hasMissingFx: isFxMissing(e.gross),
    fxManual: e.gross.fxManual === true,
    section: e.provenance.section,
    rowIndex: e.provenance.rowIndex,
  }
}

function formatPending(p: IrpfPendingFx): string {
  return `${p.amount.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${p.currency}`
}

export function computeIntereses(doc: StatementDocument, taxYear: number): InteresesResult {
  const notices: IrpfNotice[] = []
  const inYear = (date: string): boolean => Number.parseInt(date.slice(0, 4), 10) === taxYear

  const all = doc.events.filter((e): e is InterestEvent => e.kind === 'interest')
  const eventsOutsideYear = all.filter((e) => !inYear(e.date)).length
  const rows = all
    .filter((e) => inYear(e.date))
    .map(toRow)
    .sort((a, b) => a.date.localeCompare(b.date) || a.rowIndex - b.rowIndex)

  // Intereses pagados: no deducibles, solo para explicarlo.
  const paid = doc.events.filter(
    (e) => e.kind === 'fee' && e.feeType === 'financing' && inYear(e.date),
  )
  if (paid.length > 0) {
    const paidEur = paid.reduce(
      (s, e) => s + (e.kind === 'fee' && !isFxMissing(e.amount) ? Math.abs(e.amount.eur) : 0),
      0,
    )
    notices.push({
      severity: 'info',
      code: 'intereses-pagados',
      message: `El extracto trae ${paid.length} cargo(s) por intereses o financiación (saldo deudor, margen, tipos negativos)${paidEur > 0 ? ` por ${paidEur.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : ''}. No son deducibles: no se restan de los intereses cobrados ni de los dividendos.`,
    })
  }

  for (const w of doc.warnings) {
    if (w.code === 'interest-withholding') {
      notices.push({ severity: w.severity, code: w.code, message: w.message })
    }
  }

  if (rows.length === 0 && eventsOutsideYear === 0) return { notices }

  const computable = rows.filter((r) => !r.hasMissingFx)
  const missing = rows.filter((r) => r.hasMissingFx)
  const pending = new Map<string, IrpfPendingFx>()
  for (const r of missing) {
    const p = pending.get(r.currency) ?? { currency: r.currency, count: 0, amount: 0 }
    p.count += 1
    p.amount += r.amount
    pending.set(r.currency, p)
  }
  const pendingFx = [...pending.values()].sort((a, b) => a.currency.localeCompare(b.currency))

  if (missing.length > 0) {
    notices.push({
      severity: 'warn',
      code: 'intereses-fx-missing',
      message: `${missing.length} interés(es) sin tipo de cambio a euros (${pendingFx.map(formatPending).join(', ')}): fuera de la casilla 0027. Introduce el tipo oficial de cada fecha de abono en «Tipos de cambio que faltan», en el resumen, y se sumarán.`,
    })
  }
  if (eventsOutsideYear > 0) {
    notices.push({
      severity: 'info',
      code: 'intereses-fuera-ejercicio',
      message: `${eventsOutsideYear} interés(es) abonado(s) fuera de ${taxYear} no se han sumado. taxES imputa cada interés por su fecha de abono, y IBKR abona a primeros de mes los intereses del mes anterior: los de diciembre de ${taxYear}, abonados en enero, quedan para ${taxYear + 1}. La ley los imputa al ejercicio en que son exigibles (art. 14.1.a LIRPF); si tienes dudas sobre un caso concreto, consúltalo con un asesor.`,
    })
  }

  return {
    intereses: {
      casilla: '0027',
      label: 'Intereses de cuentas, depósitos y activos financieros en general',
      casillaNote:
        'Renta Web: ventana de alta de la casilla 0027, campos «Ingresos íntegros» y «Retenciones» (las retenciones las lleva el programa a la casilla 0597). A estos intereses no se les puede restar ningún gasto.',
      ingresosIntegros: computable.reduce((s, r) => s + r.eur, 0),
      retenciones: 0,
      rows,
      rowsExcludedMissingFx: missing.length,
      pendingFx,
      eventsOutsideYear,
    },
    notices,
  }
}
