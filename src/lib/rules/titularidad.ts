/**
 * Cuentas con varios titulares (cotitularidad).
 *
 * Los rendimientos del capital y las ganancias patrimoniales se atribuyen a
 * los titulares de los bienes en proporción a su participación (art. 11
 * LIRPF). Si cada titular presenta su propia declaración, cada uno declara
 * SU porcentaje de los ingresos íntegros, de las retenciones y de los gastos
 * deducibles. En gananciales, la mitad para cada cónyuge salvo que se
 * justifique otra cuota.
 *
 * Con declaración conjunta todo va en la misma declaración: los importes son
 * los de la cuenta completa.
 *
 * El reparto se aplica como los tipos de cambio manuales: sobre una copia de
 * los extractos, justo antes del motor de reglas. Así cada cifra del resumen
 * (filas, totales, doble imposición, FIFO, CSV) sale ya con la parte del
 * titular. Los extractos guardados no cambian.
 *
 * Puro: sin acceso a IndexedDB ni al DOM.
 */

import type { Money, StatementDocument } from '../parser/types'

/**
 * - `unico`: un solo titular (o no indicado). Importes de la cuenta completa.
 * - `conjunta`: varios titulares que presentan declaración conjunta.
 * - `separada`: varios titulares y cada uno presenta la suya.
 */
export type ModoTitularidad = 'unico' | 'conjunta' | 'separada'

export interface Titularidad {
  modo: ModoTitularidad
  /**
   * Parte del titular que declara, en %. Solo cuenta con `separada`; en los
   * otros modos vale 100.
   */
  porcentaje: number
}

export const TITULARIDAD_UNICA: Titularidad = { modo: 'unico', porcentaje: 100 }

/** Parte por defecto con varios titulares que declaran por separado. */
export const PORCENTAJE_POR_DEFECTO = 50

const MODOS: readonly ModoTitularidad[] = ['unico', 'conjunta', 'separada']

/** Un porcentaje válido es mayor que 0 y como mucho 100. */
export function isValidPorcentaje(p: unknown): p is number {
  return typeof p === 'number' && Number.isFinite(p) && p > 0 && p <= 100
}

export function isValidTitularidad(t: unknown): t is Titularidad {
  if (typeof t !== 'object' || t === null) return false
  const { modo, porcentaje } = t as Record<string, unknown>
  return (
    typeof modo === 'string' &&
    (MODOS as readonly string[]).includes(modo) &&
    isValidPorcentaje(porcentaje)
  )
}

/**
 * Lee un porcentaje escrito por el usuario: «50», «33,33», «33.33», «50 %».
 * `null` si no es un número válido entre 0 (excluido) y 100.
 */
export function parsePorcentaje(text: string): number | null {
  const clean = text.replace(/%/g, '').trim().replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(clean)) return null
  const value = Number(clean)
  return isValidPorcentaje(value) ? value : null
}

/** Fracción de los importes que declara este titular (1 = todo). */
export function ownershipShare(t: Titularidad | null | undefined): number {
  if (!t || t.modo !== 'separada') return 1
  return t.porcentaje / 100
}

function isMoney(value: unknown): value is Money {
  if (typeof value !== 'object' || value === null) return false
  const m = value as Record<string, unknown>
  return (
    typeof m.amount === 'number' &&
    typeof m.eur === 'number' &&
    typeof m.fxRate === 'number' &&
    typeof m.currency === 'string'
  )
}

function scaleMoney(m: Money, share: number): Money {
  // El tipo de cambio no cambia: solo el importe. `eur` se escala sin
  // redondear para que la suma de las partes sea la parte de la suma.
  return { ...m, amount: m.amount * share, eur: m.eur * share }
}

/**
 * Copia del documento con todos los importes multiplicados por `share`
 * (dividendos, retenciones, intereses, comisiones, compras y ventas). Las
 * cantidades de títulos no cambian: el coste por título se reparte igual que
 * el precio, así que el FIFO y las devoluciones de capital cuadran.
 *
 * Con `share === 1` devuelve el mismo documento.
 */
export function applyOwnershipShare<T extends StatementDocument>(doc: T, share: number): T {
  if (share === 1) return doc
  if (!(share > 0 && share <= 1)) {
    throw new Error(`Parte del titular fuera de rango: ${share}`)
  }
  const events = doc.events.map((event) => {
    const copy: Record<string, unknown> = { ...event }
    for (const [key, value] of Object.entries(event)) {
      if (isMoney(value)) copy[key] = scaleMoney(value, share)
    }
    return copy as unknown as typeof event
  })
  const totals = doc.sourceTotals
  return {
    ...doc,
    events,
    sourceTotals: totals && {
      ...totals,
      ...(totals.dividendGrossEur !== undefined && {
        dividendGrossEur: totals.dividendGrossEur * share,
      }),
      ...(totals.withholdingEur !== undefined && {
        withholdingEur: totals.withholdingEur * share,
      }),
    },
  }
}

/** «50 %», «33,33 %»: el porcentaje como se escribe en la UI. */
export function formatPorcentaje(p: number): string {
  return `${p.toLocaleString('es-ES', { maximumFractionDigits: 2 })} %`
}
