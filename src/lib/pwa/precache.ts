/**
 * Lista de ficheros que el service worker guarda para funcionar sin conexión,
 * y el /sw.js final a partir de su plantilla (`sw.js`). Puro: lo usa el plugin
 * de Vite al compilar (`vite-plugin.ts`) y se prueba sin navegador.
 */

import { createHash } from 'node:crypto'

export interface PrecacheEntry {
  /** Ruta absoluta en la web. `index.html` se guarda como `/`. */
  url: string
  /** Principio de la huella SHA-256 del contenido. */
  rev: string
}

export interface PrecacheManifest {
  /** Huella de la lista completa: cambia si cambia cualquier fichero. */
  version: string
  entries: PrecacheEntry[]
}

/**
 * Ficheros del build que no son de la web: `_headers` y `_redirects` son
 * configuración de Cloudflare Pages, y `version.json` lo añade después el
 * paquete para un servidor propio. `sw.js` no se guarda a sí mismo.
 */
const EXCLUDED = new Set(['_headers', '_redirects', 'sw.js', 'version.json'])

function isExcluded(path: string): boolean {
  const name = path.split('/').pop() ?? path
  return EXCLUDED.has(path) || name === '.DS_Store' || path.endsWith('.map')
}

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/**
 * @param files ruta relativa a `dist/` (con `/`) → contenido.
 */
export function buildPrecacheManifest(files: Map<string, string | Uint8Array>): PrecacheManifest {
  const entries: PrecacheEntry[] = []
  for (const [path, content] of files) {
    if (isExcluded(path)) continue
    entries.push({
      url: path === 'index.html' ? '/' : `/${path}`,
      rev: sha256(content).slice(0, 16),
    })
  }
  entries.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))
  const version = sha256(entries.map((e) => `${e.url} ${e.rev}`).join('\n')).slice(0, 12)
  return { version, entries }
}

export const VERSION_PLACEHOLDER = '__TAXES_SW_VERSION__'
export const PRECACHE_PLACEHOLDER = '__TAXES_SW_PRECACHE__'

/** Rellena la plantilla del service worker con la lista de ficheros. */
export function renderServiceWorker(template: string, manifest: PrecacheManifest): string {
  for (const placeholder of [VERSION_PLACEHOLDER, PRECACHE_PLACEHOLDER]) {
    if (template.split(placeholder).length !== 2) {
      throw new Error(`La plantilla del service worker debe contener ${placeholder} una sola vez`)
    }
  }
  if (!manifest.entries.some((e) => e.url === '/')) {
    throw new Error('Falta index.html en la lista de ficheros del service worker')
  }
  // Con función: un `$` en el texto no se interpreta como patrón de reemplazo.
  return template
    .replace(VERSION_PLACEHOLDER, () => manifest.version)
    .replace(PRECACHE_PLACEHOLDER, () => JSON.stringify(manifest.entries, null, 2))
}
