/**
 * El service worker (`sw.js`, ya rellenado) ejecutado en un entorno simulado:
 * Cache Storage en memoria, `fetch` falso y los eventos del navegador.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { buildPrecacheManifest, renderServiceWorker } from './precache'

const ORIGIN = 'https://taxes.test'
const FILES = new Map([
  ['index.html', '<!doctype html>'],
  ['assets/index-abc.js', 'app'],
  ['assets/activity-statement-def.js', 'lector'],
  ['manifest.webmanifest', '{}'],
])
const MANIFEST = buildPrecacheManifest(FILES)
const CACHE = `taxes-${MANIFEST.version}`

type Handler = (event: unknown) => void

/** Cache Storage mínima: nombre de caché → ruta → respuesta. */
function fakeCaches(initial: Record<string, Record<string, string>> = {}) {
  const store = new Map<string, Map<string, Response>>()
  for (const [name, entries] of Object.entries(initial)) {
    store.set(name, new Map(Object.entries(entries).map(([url, body]) => [url, new Response(body)])))
  }
  const path = (req: string | Request) => (typeof req === 'string' ? req : new URL(req.url).pathname)
  const cache = (m: Map<string, Response>) => ({
    put: async (req: string, res: Response) => void m.set(path(req), res),
    match: async (req: string) => m.get(path(req))?.clone(),
  })
  return {
    store,
    api: {
      open: async (name: string) => {
        if (!store.has(name)) store.set(name, new Map())
        return cache(store.get(name)!)
      },
      match: async (req: string) => {
        for (const m of store.values()) {
          const hit = m.get(path(req))
          if (hit) return hit.clone()
        }
        return undefined
      },
      keys: async () => [...store.keys()],
      delete: async (name: string) => store.delete(name),
    },
  }
}

function loadWorker(opts: {
  source?: string
  caches?: ReturnType<typeof fakeCaches>
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
} = {}) {
  const handlers: Record<string, Handler> = {}
  const caches = opts.caches ?? fakeCaches()
  const fetch = vi.fn(opts.fetch ?? (async (url: string) => new Response(`red:${url}`)))
  const self = {
    addEventListener: (type: string, h: Handler) => (handlers[type] = h),
    location: { origin: ORIGIN },
    clients: { claim: vi.fn(async () => {}), matchAll: vi.fn(async () => [] as unknown[]) },
    registration: { unregister: vi.fn(async () => true) },
    skipWaiting: vi.fn(),
  }
  const source = opts.source ?? renderServiceWorker(readFileSync(join(import.meta.dirname, 'sw.js'), 'utf8'), MANIFEST)
  runInNewContext(source, { self, caches: caches.api, fetch, Response, URL, Set, Promise, Error })

  /** Lanza un evento y devuelve la promesa de `waitUntil` o `respondWith` (o undefined). */
  const dispatch = (type: string, init: Record<string, unknown> = {}) => {
    let pending: Promise<unknown> | undefined
    handlers[type]!({
      ...init,
      waitUntil: (p: Promise<unknown>) => (pending = p),
      respondWith: (p: Promise<unknown>) => (pending = p),
    })
    return pending
  }
  const request = (path: string, init: { mode?: string; method?: string; origin?: string } = {}) => ({
    url: `${init.origin ?? ORIGIN}${path}`,
    method: init.method ?? 'GET',
    mode: init.mode ?? 'cors',
  })
  return { self, caches, fetch, dispatch, request }
}

describe('service worker: instalación', () => {
  it('guarda todos los ficheros, sin pasar por la caché HTTP', async () => {
    const w = loadWorker()
    await w.dispatch('install')
    const saved = w.caches.store.get(CACHE)!
    expect([...saved.keys()].sort()).toEqual(MANIFEST.entries.map((e) => e.url).sort())
    for (const [, init] of w.fetch.mock.calls) expect(init).toEqual({ cache: 'reload' })
    expect(await saved.get('/assets/activity-statement-def.js')!.text()).toBe('red:/assets/activity-statement-def.js')
  })

  it('reutiliza los /assets/ de la versión anterior, pero vuelve a pedir index.html', async () => {
    const caches = fakeCaches({
      'taxes-antigua': { '/assets/index-abc.js': 'guardado', '/': 'index antiguo' },
    })
    const w = loadWorker({ caches })
    await w.dispatch('install')
    const urls = w.fetch.mock.calls.map(([url]) => url)
    expect(urls).not.toContain('/assets/index-abc.js')
    expect(urls).toContain('/')
    const saved = caches.store.get(CACHE)!
    expect(await saved.get('/assets/index-abc.js')!.text()).toBe('guardado')
    expect(await saved.get('/')!.text()).toBe('red:/')
  })

  it('no se instala si falta un fichero', async () => {
    const w = loadWorker({
      fetch: async (url) => (url.includes('activity') ? new Response('', { status: 404 }) : new Response('ok')),
    })
    await expect(w.dispatch('install')).rejects.toThrow('/assets/activity-statement-def.js: HTTP 404')
  })

  it('guarda una copia limpia de una respuesta redirigida, con sus cabeceras', async () => {
    const w = loadWorker({
      fetch: async (url) => {
        const res = new Response(`red:${url}`, { headers: { 'Content-Security-Policy': "default-src 'self'" } })
        if (url === '/') Object.defineProperty(res, 'redirected', { value: true })
        return res
      },
    })
    await w.dispatch('install')
    const index = w.caches.store.get(CACHE)!.get('/')!
    expect(index.redirected).toBe(false)
    expect(index.headers.get('Content-Security-Policy')).toBe("default-src 'self'")
    expect(await index.text()).toBe('red:/')
  })
})

describe('service worker: activación y versión nueva', () => {
  it('borra solo las cachés de versiones anteriores de taxES y toma el control', async () => {
    const caches = fakeCaches({ 'taxes-antigua': {}, [CACHE]: {}, 'otra-cosa': {} })
    const w = loadWorker({ caches })
    await w.dispatch('activate')
    expect([...caches.store.keys()].sort()).toEqual([CACHE, 'otra-cosa'].sort())
    expect(w.self.clients.claim).toHaveBeenCalled()
  })

  it('espera a que el usuario pida recargar para activarse', async () => {
    const w = loadWorker()
    await w.dispatch('install')
    expect(w.self.skipWaiting).not.toHaveBeenCalled()
    w.dispatch('message', { data: { type: 'OTRA_COSA' } })
    expect(w.self.skipWaiting).not.toHaveBeenCalled()
    w.dispatch('message', { data: { type: 'SKIP_WAITING' } })
    expect(w.self.skipWaiting).toHaveBeenCalled()
  })
})

describe('service worker: peticiones', () => {
  async function installed() {
    const w = loadWorker()
    await w.dispatch('install')
    w.fetch.mockClear()
    return w
  }

  it('sirve de la caché los ficheros guardados, también el lector del Informe de Actividad', async () => {
    const w = await installed()
    const res = (await w.dispatch('fetch', { request: w.request('/assets/activity-statement-def.js') })) as Response
    expect(await res.text()).toBe('red:/assets/activity-statement-def.js')
    expect(w.fetch).not.toHaveBeenCalled()
  })

  it('responde a las rutas de la app con index.html guardado', async () => {
    const w = await installed()
    for (const path of ['/', '/conceptos', '/renta-web', '/index.html']) {
      const res = (await w.dispatch('fetch', { request: w.request(path, { mode: 'navigate' }) })) as Response
      expect(await res.text()).toBe('red:/')
    }
    expect(w.fetch).not.toHaveBeenCalled()
  })

  it('deja ir a la red lo que no es de la app', async () => {
    const w = await installed()
    const untouched = [
      w.request('/api/health', { mode: 'navigate' }),
      w.request('/api/health'),
      w.request('/version.json', { mode: 'navigate' }),
      w.request('/conceptos'), // no es una navegación
      w.request('/', { method: 'POST' }),
      w.request('/assets/index-abc.js', { origin: 'https://otra-web.test' }),
    ]
    for (const request of untouched) expect(w.dispatch('fetch', { request })).toBeUndefined()
  })

  it('si algo no estuviera guardado, lo pide a la red', async () => {
    const w = loadWorker()
    const res = (await w.dispatch('fetch', { request: w.request('/conceptos', { mode: 'navigate' }) })) as Response
    expect(w.fetch).toHaveBeenCalledTimes(1)
    expect(res).toBeInstanceOf(Response)
  })
})

describe('service worker de retirada', () => {
  it('borra las cachés de taxES, se da de baja y recarga las pestañas', async () => {
    const caches = fakeCaches({ 'taxes-x': {}, 'otra-cosa': {} })
    const tab = { url: 'http://localhost:5173/conceptos', navigate: vi.fn(async () => {}) }
    const w = loadWorker({ caches, source: readFileSync(join(import.meta.dirname, 'sw-retirada.js'), 'utf8') })
    w.self.clients.matchAll.mockResolvedValue([tab])

    w.dispatch('install')
    expect(w.self.skipWaiting).toHaveBeenCalled()
    await w.dispatch('activate')
    expect([...caches.store.keys()]).toEqual(['otra-cosa'])
    expect(w.self.registration.unregister).toHaveBeenCalled()
    expect(tab.navigate).toHaveBeenCalledWith(tab.url)
  })
})
