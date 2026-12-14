/**
 * Plugin de Vite para el modo sin conexión (PWA), sin dependencias:
 *
 * - Al compilar, cuando `dist/` ya está escrito (con lo de `public/`), genera
 *   `dist/sw.js` desde la plantilla `sw.js` con la lista de TODOS los ficheros
 *   de la web, también los que se cargan bajo demanda con `import()`.
 * - En desarrollo sirve en /sw.js el service worker de retirada
 *   (`sw-retirada.js`), que quita el que hubiera dejado `npm start` en el
 *   mismo puerto.
 *
 * Se descartó `vite-plugin-pwa`: con Workbox añade unos 300 paquetes de
 * desarrollo (Babel, plugins de Rollup…) para lo que aquí es una lista de
 * ficheros, y genera un service worker minificado. Este se publica legible.
 */

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin, ResolvedConfig } from 'vite'
import { buildPrecacheManifest, renderServiceWorker } from './precache'

// Vite reescribe `import.meta.url` al cargar `vite.config.ts`: apunta a este fichero.
const HERE = dirname(fileURLToPath(import.meta.url))

function listFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...listFiles(full))
    else out.push(full)
  }
  return out
}

export function serviceWorker(): Plugin {
  let config: ResolvedConfig
  return {
    name: 'taxes-service-worker',
    configResolved(resolved) {
      config = resolved
    },
    configureServer(server) {
      const retirada = readFileSync(join(HERE, 'sw-retirada.js'), 'utf8')
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== '/sw.js') return next()
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.end(retirada)
      })
    },
    writeBundle() {
      const outDir = resolve(config.root, config.build.outDir)
      const files = new Map<string, Buffer>()
      for (const file of listFiles(outDir)) {
        files.set(relative(outDir, file).split(sep).join('/'), readFileSync(file))
      }
      const manifest = buildPrecacheManifest(files)
      const template = readFileSync(join(HERE, 'sw.js'), 'utf8')
      writeFileSync(join(outDir, 'sw.js'), renderServiceWorker(template, manifest))
      config.logger.info(
        `sw.js: ${manifest.entries.length} ficheros para usar sin conexión (versión ${manifest.version})`,
      )
    },
  }
}
