import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Script } from 'node:vm'
import { describe, expect, it } from 'vitest'
import {
  buildPrecacheManifest,
  PRECACHE_PLACEHOLDER,
  renderServiceWorker,
  VERSION_PLACEHOLDER,
} from './precache'

const TEMPLATE = readFileSync(join(import.meta.dirname, 'sw.js'), 'utf8')

function distFiles(extra: Record<string, string> = {}): Map<string, string> {
  return new Map(
    Object.entries({
      'index.html': '<!doctype html>',
      'assets/index-abc.js': 'console.log(1)',
      'assets/index-abc.css': 'body{}',
      // Los que se cargan con import(): el lector del Informe de Actividad y las páginas.
      'assets/activity-statement-def.js': 'export const bce = {}',
      'assets/Home-ghi.js': 'export default {}',
      'manifest.webmanifest': '{}',
      'icons/icon-192.png': 'png',
      _headers: '/*',
      _redirects: '/* /index.html 200',
      'sw.js': 'antiguo',
      'version.json': '{}',
      'assets/index-abc.js.map': '{}',
      'icons/.DS_Store': 'x',
      ...extra,
    }),
  )
}

describe('buildPrecacheManifest', () => {
  it('lista todos los ficheros de la web, también los que se cargan bajo demanda', () => {
    const { entries } = buildPrecacheManifest(distFiles())
    expect(entries.map((e) => e.url)).toEqual([
      '/',
      '/assets/Home-ghi.js',
      '/assets/activity-statement-def.js',
      '/assets/index-abc.css',
      '/assets/index-abc.js',
      '/icons/icon-192.png',
      '/manifest.webmanifest',
    ])
    for (const e of entries) expect(e.rev).toMatch(/^[0-9a-f]{16}$/)
  })

  it('deja fuera la configuración de Cloudflare, sw.js, version.json, los .map y .DS_Store', () => {
    const urls = buildPrecacheManifest(distFiles()).entries.map((e) => e.url)
    for (const url of ['/_headers', '/_redirects', '/sw.js', '/version.json', '/assets/index-abc.js.map', '/icons/.DS_Store']) {
      expect(urls).not.toContain(url)
    }
  })

  it('la versión no depende del orden de los ficheros y cambia si cambia cualquiera', () => {
    const files = distFiles()
    const reversed = new Map([...files].reverse())
    const a = buildPrecacheManifest(files)
    expect(buildPrecacheManifest(reversed).version).toBe(a.version)
    expect(a.version).toMatch(/^[0-9a-f]{12}$/)

    const changed = buildPrecacheManifest(distFiles({ 'assets/About-x.js': 'commit nuevo' }))
    expect(changed.version).not.toBe(a.version)
    const edited = buildPrecacheManifest(distFiles({ 'index.html': '<!doctype html><p>' }))
    expect(edited.version).not.toBe(a.version)
  })

  it('una huella para contenidos binarios', () => {
    const files = new Map<string, Uint8Array>([
      ['index.html', new TextEncoder().encode('<!doctype html>')],
      ['icons/icon-512.png', new Uint8Array([137, 80, 78, 71])],
    ])
    expect(buildPrecacheManifest(files).entries).toHaveLength(2)
  })
})

describe('renderServiceWorker', () => {
  const manifest = buildPrecacheManifest(distFiles())

  it('rellena la plantilla real y el resultado es JavaScript válido', () => {
    const sw = renderServiceWorker(TEMPLATE, manifest)
    expect(sw).not.toContain(VERSION_PLACEHOLDER)
    expect(sw).not.toContain(PRECACHE_PLACEHOLDER)
    expect(sw).toContain(`const VERSION = '${manifest.version}'`)
    expect(sw).toContain('"/assets/activity-statement-def.js"')
    // Solo lo compila, no lo ejecuta.
    expect(() => new Script(sw)).not.toThrow()
  })

  it('no interpreta los $ del texto como patrones de reemplazo', () => {
    const odd = buildPrecacheManifest(distFiles({ "assets/a$&b$'.js": 'x' }))
    expect(renderServiceWorker(TEMPLATE, odd)).toContain("/assets/a$&b$'.js")
  })

  it('falla si a la plantilla le falta un hueco o lo tiene repetido', () => {
    expect(() => renderServiceWorker('const x = 1', manifest)).toThrow(VERSION_PLACEHOLDER)
    const twice = `${TEMPLATE}\n// ${PRECACHE_PLACEHOLDER}`
    expect(() => renderServiceWorker(twice, manifest)).toThrow(PRECACHE_PLACEHOLDER)
  })

  it('falla si la lista no lleva index.html', () => {
    const noIndex = buildPrecacheManifest(new Map([['assets/a.js', 'x']]))
    expect(() => renderServiceWorker(TEMPLATE, noIndex)).toThrow('index.html')
  })
})
