import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import { registerServiceWorker } from '@lib/pwa/register'
import './style.css'

createApp(App)
  .use(createPinia())
  .use(router)
  .mount('#app')

// Modo sin conexión: guarda la web en el navegador tras la primera visita.
registerServiceWorker()
