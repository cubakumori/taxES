import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'path'

export default defineConfig({
  plugins: [vue(), tailwindcss()],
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
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/samples/**'],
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
