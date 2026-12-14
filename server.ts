import express from 'express'
import helmet from 'helmet'
import { createServer as createHttpServer } from 'http'
import { fileURLToPath } from 'url'
import { basename, dirname, resolve } from 'path'
import { api } from './api/index'

const __dirname = dirname(fileURLToPath(import.meta.url))

const rawPort = process.env.PORT
const parsedPort = rawPort ? Number(rawPort) : 5173
if (!Number.isInteger(parsedPort) || parsedPort <= 0 || parsedPort > 65535) {
  console.error(`PORT inválido: "${rawPort}". Debe ser un entero entre 1 y 65535.`)
  process.exit(1)
}
const PORT = parsedPort
const isDev = process.env.NODE_ENV !== 'production'

// Interfaz de escucha. Por defecto SOLO loopback: en dev, Vite sirve la raíz
// del proyecto tal cual (código fuente y cualquier fichero que haya dentro,
// incluidos los extractos reales de `samples/`), así que escuchar en todas las
// interfaces los dejaría descargables desde la red local. Para self-host tras
// un proxy en otra máquina o dentro de un contenedor, exportar HOST=0.0.0.0
// de forma explícita.
const HOST = process.env.HOST?.trim() || '127.0.0.1'
const isLoopback = HOST === '127.0.0.1' || HOST === '::1' || HOST === 'localhost'

// Mantener sincronizado con `public/_headers` (canal Cloudflare Pages).
const PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), accelerometer=(), gyroscope=(), magnetometer=()'

// Ficheros de `dist/` que no se guardan en caché HTTP sin revalidar. Mantener
// sincronizado con `public/_headers`.
const REVALIDATE_ALWAYS = new Set(['sw.js', 'manifest.webmanifest'])

async function start() {
  const app = express()
  const httpServer = createHttpServer(app)

  // En producción servimos el SPA estático y solo /api/health (sin cuerpo).
  // CSP estricta: la app no carga assets de terceros ni hace fetch fuera de
  // 'self'; los datos del usuario nunca salen del navegador. Si en el futuro
  // se añade /api/ai/* u otro proxy, ajustar `connect-src` con su dominio.
  // En dev no aplicamos CSP porque Vite middleware inyecta HMR con eval.
  if (!isDev) {
    app.use(
      helmet({
        contentSecurityPolicy: {
          useDefaults: true,
          directives: {
            'default-src': ["'self'"],
            'script-src': ["'self'"],
            'style-src': ["'self'", "'unsafe-inline'"],
            'img-src': ["'self'", 'data:'],
            'font-src': ["'self'", 'data:'],
            'connect-src': ["'self'"],
            'object-src': ["'none'"],
            'base-uri': ["'self'"],
            'form-action': ["'self'"],
            'frame-ancestors': ["'none'"],
            'upgrade-insecure-requests': [],
          },
        },
        crossOriginEmbedderPolicy: false,
        referrerPolicy: { policy: 'no-referrer' },
        // taxES no debe embeberse en ningún iframe (mitiga clickjacking más
        // allá de `frame-ancestors`). Mantener alineado con `public/_headers`
        // para que ambos canales — Express y Cloudflare Pages — entreguen la
        // misma política.
        xFrameOptions: { action: 'deny' },
      }),
    )
    // helmet no gestiona Permissions-Policy; la añadimos a mano para igualar
    // lo que entrega `public/_headers`.
    app.use((_req, res, next) => {
      res.setHeader('Permissions-Policy', PERMISSIONS_POLICY)
      next()
    })
  }

  // /api/health es GET y no consume cuerpo. No registramos express.json para
  // mantener mínima la superficie de ataque del backend.
  app.use('/api', api)

  if (isDev) {
    const { createServer } = await import('vite')
    const vite = await createServer({
      server: {
        middlewareMode: true,
        // El WebSocket de HMR comparte nuestro servidor HTTP. Sin esto, Vite
        // abre uno propio en el puerto 24678 escuchando en todas las
        // interfaces, saltándose HOST.
        hmr: { server: httpServer },
      },
      appType: 'spa',
    })
    app.use(vite.middlewares)
  } else {
    const distPath = resolve(__dirname, 'dist')
    // Los assets de Vite llevan hash en el nombre: cacheables como inmutables
    // durante un año (igual que la regla `/assets/*` de `public/_headers`).
    // Un asset inexistente (p. ej. un chunk de un despliegue anterior pedido
    // por una pestaña que quedó abierta) responde 404 aquí mismo en vez de
    // caer al `index.html` del fallback SPA, que el navegador intentaría
    // ejecutar como JavaScript.
    app.use(
      '/assets',
      express.static(resolve(distPath, 'assets'), {
        immutable: true,
        maxAge: '1y',
      }),
      (_req, res) => {
        res.status(404).type('text/plain').send('Not found')
      },
    )
    // Modo sin conexión (PWA): el service worker y el manifest se revalidan
    // en cada visita (igual que en `public/_headers`); en una caché larga, los
    // navegadores tardarían en enterarse de que hay una versión nueva. La CSP
    // de arriba ya los cubre: `script-src 'self'` vale para el worker (no hay
    // `worker-src`) y `default-src 'self'` para el manifest.
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          if (REVALIDATE_ALWAYS.has(basename(filePath))) res.setHeader('Cache-Control', 'no-cache')
        },
      }),
    )
    app.get('*', (_req, res) => {
      res.sendFile(resolve(distPath, 'index.html'))
    })
  }

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`El puerto ${PORT} ya está en uso en ${HOST}. Cierra el otro proceso o cambia PORT.`)
    } else {
      console.error('Error del servidor HTTP:', err)
    }
    process.exit(1)
  })

  httpServer.listen(PORT, HOST, () => {
    const shownHost = isLoopback ? 'localhost' : HOST
    console.log(`▲ taxES listo en http://${shownHost}:${PORT}  (${isDev ? 'dev' : 'prod'})`)
    if (isDev && !isLoopback) {
      console.warn(
        `⚠ HOST=${HOST} en modo dev: el código fuente del proyecto queda accesible desde la red. Úsalo solo en redes de confianza.`,
      )
    }
  })
}

start().catch((err) => {
  console.error('Error al arrancar el servidor:', err)
  process.exit(1)
})
