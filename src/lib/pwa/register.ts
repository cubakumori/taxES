/**
 * Registro del service worker (`sw.js`) y su estado para la UI: si la app ya
 * funciona sin conexión y si hay una versión nueva esperando.
 *
 * Solo actúa en producción (`npm run build`): en desarrollo quita cualquier
 * service worker que hubiera dejado `npm start` en el mismo puerto.
 */

import { reactive, readonly } from 'vue'

export type OfflineStatus =
  /** Navegador sin service workers: la app funciona, pero solo con conexión. */
  | 'unsupported'
  /** Desarrollo (`npm run dev`): sin service worker. */
  | 'dev'
  /** Primera visita: guardando la web en el navegador. */
  | 'installing'
  /** Guardada y esta página ya la usa: funciona sin conexión. */
  | 'ready'
  /** Guardada, pero la página se cargó saltándose el service worker (recarga forzada). */
  | 'reload'
  /** No se pudo guardar; se reintenta en la próxima visita. */
  | 'error'

const state = reactive({
  offline: 'installing' as OfflineStatus,
  /** Hay una versión nueva instalada que espera a que el usuario recargue. */
  updateAvailable: false,
})

export const pwa = readonly(state)

/** Cada cuánto se pregunta al servidor si hay versión nueva con la app abierta. */
const UPDATE_CHECK_MS = 60 * 60 * 1000

let userAskedToReload = false

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) {
    state.offline = 'unsupported'
    return
  }
  if (!import.meta.env.PROD) {
    state.offline = 'dev'
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
    return
  }
  // Tras `load`: la primera descarga de la web completa no compite con el arranque.
  if (document.readyState === 'complete') void register()
  else window.addEventListener('load', () => void register(), { once: true })
}

async function register(): Promise<void> {
  const sw = navigator.serviceWorker
  const hadController = sw.controller !== null

  sw.addEventListener('controllerchange', () => {
    if (userAskedToReload) {
      window.location.reload()
    } else if (hadController) {
      // Otra pestaña aplicó una versión nueva: esta sigue con el código
      // anterior, que ya no está guardado.
      state.updateAvailable = true
    } else {
      // Primera visita: el service worker acaba de tomar el control.
      state.offline = 'ready'
    }
  })

  // Un fichero bajo demanda que ya no existe: la web publicada es más nueva
  // que esta pestaña. https://vite.dev/guide/build#load-error-handling
  window.addEventListener('vite:preloadError', () => {
    state.updateAvailable = true
  })

  let registration: ServiceWorkerRegistration
  try {
    registration = await sw.register('/sw.js', { scope: '/' })
  } catch {
    state.offline = 'error'
    return
  }

  if (sw.controller) state.offline = 'ready'
  else if (registration.active) state.offline = 'reload'

  const watch = (worker: ServiceWorker | null) => {
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && sw.controller) state.updateAvailable = true
      if (worker.state === 'redundant' && state.offline === 'installing') state.offline = 'error'
    })
  }
  if (registration.waiting && hadController) state.updateAvailable = true
  watch(registration.installing)
  registration.addEventListener('updatefound', () => watch(registration.installing))

  // Sin conexión, la comprobación falla: no pasa nada, se reintenta.
  setInterval(() => void registration.update().catch(() => {}), UPDATE_CHECK_MS)
}

/** Aplica la versión nueva y recarga. Solo cuando el usuario lo pide. */
export async function applyUpdate(): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration()
  if (registration?.waiting) {
    userAskedToReload = true
    registration.waiting.postMessage({ type: 'SKIP_WAITING' })
  } else {
    window.location.reload()
  }
}
