// Service worker «de retirada»: borra lo que guardó el de taxES, se da de baja
// y recarga las pestañas abiertas, que vuelven a cargarse del servidor.
//
// - En desarrollo (`npm run dev`) se sirve en /sw.js en lugar del real
//   (`src/lib/pwa/vite-plugin.ts`). `npm start` y `npm run dev` usan el mismo
//   puerto: sin esto, el service worker que dejó `npm start` seguiría sirviendo
//   la versión compilada en vez del código en desarrollo.
// - Si algún día hubiera que quitar el modo sin conexión de la web publicada,
//   basta con publicar este fichero como /sw.js: los navegadores lo recogen en
//   su próxima comprobación de versión.

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((key) => key.startsWith('taxes-')).map((key) => caches.delete(key)))
      await self.registration.unregister()
      const windows = await self.clients.matchAll({ type: 'window' })
      // Una pestaña que no se deje recargar no debe impedir lo demás.
      await Promise.all(windows.map((client) => client.navigate(client.url).catch(() => {})))
    })(),
  )
})
