import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'path'
import { serviceWorker } from './src/lib/pwa/vite-plugin'

const { version } = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as {
  version: string
}

/**
 * Commit corto del código que se compila, para que «Acerca de» diga
 * exactamente qué versión se está sirviendo. Cloudflare Pages y GitHub
 * Actions lo dan en una variable; en local se pregunta a git.
 */
function buildCommit(): string {
  const fromCi = process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA
  if (fromCi) return fromCi.slice(0, 7)
  try {
    return execSync('git rev-parse --short=7 HEAD', {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim()
  } catch {
    return ''
  }
}

/**
 * Escapa los caracteres con significado en un patrón glob, para usar una ruta
 * literal en `server.fs.deny` (la carpeta del proyecto puede llevar corchetes).
 */
function escapeGlob(path: string): string {
  return path.replace(/[\\[\]{}()*?!+@]/g, '\\$&')
}

export default defineConfig({
  // serviceWorker(): genera dist/sw.js (modo sin conexión), ver src/lib/pwa/.
  plugins: [vue(), tailwindcss(), serviceWorker()],
  // Solo los usa «Acerca de»: un commit nuevo cambia ese fichero y ningún otro
  // (más `sw.js`, cuya lista lleva la huella de cada fichero).
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_COMMIT__: JSON.stringify(buildCommit()),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // El único chunk grande es el del parser del Informe de Actividad, que
    // lleva dentro el histórico de tipos BCE (~0,7 MB). Se carga bajo demanda
    // al subir ese informe, no en el arranque; el aviso de Rollup por tamaño
    // no aporta nada para él. Si el chunk de ENTRADA se acerca a este límite,
    // algo ha vuelto a arrastrar el histórico al bundle inicial.
    chunkSizeWarningLimit: 800,
  },
  server: {
    fs: {
      // Defensa en profundidad para el modo dev: Vite sirve cualquier fichero
      // de la raíz del proyecto, y `samples/` contiene extractos reales del
      // desarrollador. Aunque `server.ts` ya solo escucha en loopback, negamos
      // la carpeta para que tampoco salga si alguien arranca con HOST=0.0.0.0.
      // (La lista sustituye a la de Vite, por eso repetimos sus valores por
      // defecto.)
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/samples/**',
        '**/my.docs/**',
        // Solo la carpeta `ibkr/` de la raíz: `src/lib/parser/ibkr/` es código
        // de la app y tiene que servirse.
        `${escapeGlob(resolve(__dirname, 'ibkr'))}/**`,
      ],
    },
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@components': resolve(__dirname, 'src/components'),
      '@composables': resolve(__dirname, 'src/composables'),
      '@layouts': resolve(__dirname, 'src/layouts'),
      '@lib': resolve(__dirname, 'src/lib'),
      '@pages': resolve(__dirname, 'src/pages'),
      '@schemas': resolve(__dirname, 'src/schemas'),
      '@services': resolve(__dirname, 'src/services'),
      '@stores': resolve(__dirname, 'src/stores'),
      '@types': resolve(__dirname, 'src/types'),
      '@utils': resolve(__dirname, 'src/utils'),
      '@workers': resolve(__dirname, 'src/workers'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
