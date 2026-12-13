/**
 * Persistencia de los tipos de cambio introducidos a mano (`src/lib/fx/manual.ts`).
 * Una sola lista para toda la app, en el almacén `meta` de IndexedDB: un tipo
 * es un dato de una fecha, no de una sesión.
 */

import { isValidManualFxRate, type ManualFxRate } from '../fx/manual'
import { dbGet, dbPut, STORES } from './db'

const MANUAL_FX_KEY = 'manualFxRates'

export async function loadManualFxRates(): Promise<ManualFxRate[]> {
  const stored = await dbGet<unknown>(STORES.meta, MANUAL_FX_KEY)
  if (!Array.isArray(stored)) return []
  // Lo que venga de IndexedDB se filtra igual que un import: una entrada
  // corrupta no debe colarse en el cálculo.
  return stored.filter(
    (r): r is ManualFxRate =>
      typeof r === 'object' && r !== null && isValidManualFxRate(r as ManualFxRate),
  )
}

export async function saveManualFxRates(rates: readonly ManualFxRate[]): Promise<void> {
  // Copia plana: IndexedDB no puede clonar los proxies reactivos de Vue.
  await dbPut(
    STORES.meta,
    rates.map((r) => ({ ...r })),
    MANUAL_FX_KEY,
  )
}
