/**
 * Actualiza `src/lib/fx/bce-rates.json` con los tipos de cambio de referencia
 * del Banco Central Europeo.
 *
 * Fuente: https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip
 * Formato ECB: `1 EUR = X <currency>` (para convertir X a EUR, dividir entre
 * el rate). El JSON es data estática y se comitea; lo refresca cada semana el
 * workflow `.github/workflows/fx-update.yml`.
 *
 * Como se ejecuta sin supervisión, el script se niega a sobrescribir el JSON
 * si la descarga parece truncada (menos fechas, última fecha anterior o
 * divisas que desaparecen) y no toca el archivo si los tipos no han cambiado.
 *
 * Uso: `npm run fx:update`
 */

import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const OUTPUT = resolve(__dirname, '..', 'src', 'lib', 'fx', 'bce-rates.json')

/** Año mínimo a incluir. Anteriores se recortan para ahorrar tamaño. */
const MIN_YEAR = 2020

/** Divisas a conservar (el ECB publica muchas históricas hoy descontinuadas). */
const KEEP_CURRENCIES = new Set([
  'USD', 'JPY', 'BGN', 'CZK', 'DKK', 'GBP', 'HUF', 'PLN', 'RON', 'SEK',
  'CHF', 'ISK', 'NOK', 'AUD', 'BRL', 'CAD', 'CNY', 'HKD', 'IDR', 'ILS',
  'INR', 'KRW', 'MXN', 'MYR', 'NZD', 'PHP', 'SGD', 'THB', 'ZAR', 'TRY',
])

async function fetchCsv(): Promise<string> {
  const url = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip'
  console.log(`Descargando ${url}…`)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`ECB devolvió HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const tmpZip = join(tmpdir(), 'taxes-ecb-eurofxref.zip')
  writeFileSync(tmpZip, buf)
  const result = spawnSync('unzip', ['-p', tmpZip], {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  })
  if (result.status !== 0) {
    throw new Error(`unzip falló: ${result.stderr}`)
  }
  return result.stdout
}

interface Bundle {
  updatedAt: string
  currencies: string[]
  rates: Record<string, Record<string, number>>
}

function readExisting(): Bundle | null {
  try {
    return JSON.parse(readFileSync(OUTPUT, 'utf8')) as Bundle
  } catch {
    return null
  }
}

/** Serialización canónica (claves ordenadas) para comparar dos históricos. */
function canonical(rates: Bundle['rates']): string {
  return JSON.stringify(
    Object.keys(rates)
      .sort()
      .map((date) => [
        date,
        Object.keys(rates[date])
          .sort()
          .map((code) => [code, rates[date][code]]),
      ]),
  )
}

/**
 * Lanza si el histórico descargado es peor que el que ya tenemos: una descarga
 * truncada dejaría operaciones sin tipo de cambio de forma silenciosa.
 */
function assertNotWorse(
  existing: Bundle,
  rates: Bundle['rates'],
  codes: readonly string[],
): void {
  const oldDates = Object.keys(existing.rates).sort()
  const newDates = Object.keys(rates).sort()
  const oldLast = oldDates[oldDates.length - 1] ?? ''
  const newLast = newDates[newDates.length - 1] ?? ''
  if (newDates.length < oldDates.length) {
    throw new Error(
      `Descarga sospechosa: ${newDates.length} fechas frente a las ${oldDates.length} actuales. No se sobrescribe.`,
    )
  }
  if (newLast < oldLast) {
    throw new Error(
      `Descarga sospechosa: la última fecha (${newLast}) es anterior a la actual (${oldLast}). No se sobrescribe.`,
    )
  }
  const lost = existing.currencies.filter((c) => !codes.includes(c))
  if (lost.length > 0) {
    throw new Error(
      `Descarga sospechosa: faltan divisas que hoy sí están (${lost.join(', ')}). No se sobrescribe.`,
    )
  }
}

async function main(): Promise<void> {
  const csv = await fetchCsv()
  const lines = csv.split('\n').filter(Boolean)
  if (lines.length < 2) {
    throw new Error('CSV inesperado: menos de 2 líneas')
  }

  const headers = lines[0].split(',')
  if (headers[0] !== 'Date') {
    throw new Error('La primera columna debe ser "Date"')
  }
  const currencyIndices: Array<{ code: string; idx: number }> = []
  for (let i = 1; i < headers.length; i++) {
    const code = headers[i].trim()
    if (!code) continue
    if (!KEEP_CURRENCIES.has(code)) continue
    currencyIndices.push({ code, idx: i })
  }
  const keptCodes = currencyIndices.map((c) => c.code).sort()
  console.log(`Columnas conservadas: ${keptCodes.join(', ')}`)

  const rates: Record<string, Record<string, number>> = {}
  let totalRows = 0
  let keptRows = 0

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',')
    const date = cols[0]?.trim()
    if (!date) continue
    totalRows += 1
    const year = Number.parseInt(date.slice(0, 4), 10)
    if (year < MIN_YEAR) continue

    const dayRates: Record<string, number> = {}
    for (const { code, idx } of currencyIndices) {
      const raw = cols[idx]?.trim()
      if (!raw || raw === 'N/A') continue
      const n = Number.parseFloat(raw)
      if (!Number.isFinite(n) || n <= 0) continue
      dayRates[code] = n
    }
    if (Object.keys(dayRates).length > 0) {
      rates[date] = dayRates
      keptRows += 1
    }
  }

  const existing = readExisting()
  if (existing) {
    assertNotWorse(existing, rates, keptCodes)
    if (
      canonical(existing.rates) === canonical(rates) &&
      existing.currencies.join() === keptCodes.join()
    ) {
      console.log('Sin cambios: el histórico ya está al día.')
      return
    }
  }

  const lastDate = Object.keys(rates).sort().pop()

  const bundle: Bundle = {
    updatedAt: new Date().toISOString(),
    currencies: keptCodes,
    rates,
  }

  const json = JSON.stringify(bundle)
  writeFileSync(OUTPUT, json, 'utf8')
  const sizeKb = (json.length / 1024).toFixed(1)
  console.log(
    `OK → ${OUTPUT}\n  ${keptRows} fechas conservadas (de ${totalRows} totales, desde ${MIN_YEAR}), última: ${lastDate}\n  ${keptCodes.length} divisas\n  ${sizeKb} KB`,
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
