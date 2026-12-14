<script setup lang="ts">
import { ref } from 'vue'
import { RefreshCw, X } from 'lucide-vue-next'
import { applyUpdate, pwa } from '@lib/pwa/register'

// La versión nueva no se aplica sola: espera a que el usuario recargue. Si
// cierra el aviso, se usará la próxima vez que abra la app.
const dismissed = ref(false)
const reloading = ref(false)

function reload() {
  reloading.value = true
  void applyUpdate()
}
</script>

<template>
  <div
    v-if="pwa.updateAvailable && !dismissed"
    role="status"
    data-testid="update-banner"
    class="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:right-4 z-50 print:hidden flex items-center gap-3 rounded-xl border border-slate-200 bg-white shadow-lg px-4 py-3 text-sm text-slate-700"
  >
    <span>Hay una versión nueva de taxES.</span>
    <button
      type="button"
      class="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-60"
      :disabled="reloading"
      @click="reload"
    >
      <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': reloading }" />
      Recargar
    </button>
    <button
      type="button"
      class="ml-auto sm:ml-0 p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
      aria-label="Cerrar el aviso"
      title="La versión nueva se usará la próxima vez que abras taxES"
      @click="dismissed = true"
    >
      <X class="w-4 h-4" />
    </button>
  </div>
</template>
