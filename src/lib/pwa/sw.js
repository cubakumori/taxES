// Service worker de taxES: guarda la app entera en el navegador para que
// funcione sin conexión tras la primera visita.
//
// Solo guarda y sirve ficheros de esta misma web. No pide nada a otros sitios
// ni envía datos: los extractos y las sesiones no pasan por aquí (se leen y se
// guardan en el navegador, en IndexedDB).
//
// Este fichero se publica tal cual como /sw.js. Al compilar solo se rellenan
// VERSION y PRECACHE (`src/lib/pwa/vite-plugin.ts`).

/** Huella de esta versión de la web: cambia si cambia cualquier fichero. */
const VERSION = '__TAXES_SW_VERSION__'

/**
 * Todos los ficheros de la web, también los que la app carga bajo demanda (el
 * lector del Informe de Actividad, cada página…). `rev` es el principio de la
 * huella SHA-256 de su contenido.
 *
 * @type {{ url: string, rev: string }[]}
 */
const PRECACHE = __TAXES_SW_PRECACHE__

const CACHE_PREFIX = 'taxes-'
const CACHE = `${CACHE_PREFIX}${VERSION}`
const PRECACHED = new Set(PRECACHE.map((entry) => entry.url))

// Instalación: descarga y guarda la web completa. Si falla un solo fichero,
// la versión nueva no se instala y el navegador lo reintenta más tarde; la que
// ya estaba sigue funcionando.
self.addEventListener('install', (event) => {
  event.waitUntil(precache())
})

async function precache() {
  const cache = await caches.open(CACHE)
  await Promise.all(
    PRECACHE.map(async ({ url }) => {
      // Los ficheros de /assets/ llevan su huella en el nombre: si ya estaban
      // guardados por la versión anterior, son idénticos y no se descargan.
      if (url.startsWith('/assets/')) {
        const previous = await caches.match(url)
        if (previous) return cache.put(url, previous)
      }
      // `reload`: directo del servidor, sin pasar por la caché HTTP.
      const response = await fetch(url, { cache: 'reload' })
      if (!response.ok) throw new Error(`No se pudo guardar ${url}: HTTP ${response.status}`)
      await cache.put(url, withoutRedirect(response))
    }),
  )
}

/**
 * Una respuesta que llegó tras una redirección no se puede servir a una
 * navegación (el navegador la rechaza). Se guarda una copia limpia, con las
 * mismas cabeceras (también la CSP).
 */
function withoutRedirect(response) {
  if (!response.redirected) return response
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}

// Activación: borra lo guardado por versiones anteriores y toma el control de
// las pestañas abiertas. En la primera visita, así la página ya funciona sin
// conexión sin tener que recargarla.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
          .map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

// Una versión nueva espera a que el usuario pulse «Recargar» en el aviso: la
// app no cambia a mitad de una sesión.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  const path = url.pathname
  if (PRECACHED.has(path)) {
    event.respondWith(fromCache(path, request))
  } else if (request.mode === 'navigate' && isAppRoute(path)) {
    // /conceptos, /renta-web…: no son ficheros; las resuelve vue-router en
    // el navegador a partir de index.html (guardado como `/`).
    event.respondWith(fromCache('/', request))
  }
  // El resto (/api/health, /version.json…) va a la red, como sin service worker.
})

/** Rutas de la app: sin extensión de fichero y fuera de /api/. */
function isAppRoute(path) {
  if (path === '/index.html') return true
  return !path.startsWith('/api/') && !/\.[^/]+$/.test(path)
}

async function fromCache(key, request) {
  const cache = await caches.open(CACHE)
  return (await cache.match(key)) || fetch(request)
}
