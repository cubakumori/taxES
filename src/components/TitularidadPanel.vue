<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Users } from 'lucide-vue-next'
import {
  formatPorcentaje,
  type ModoTitularidad,
  parsePorcentaje,
  PORCENTAJE_POR_DEFECTO,
} from '@lib/rules'
import { useSessionStore } from '@stores/session'
import FuenteLinks from './FuenteLinks.vue'
import TermInfo from './TermInfo.vue'

const props = defineProps<{
  /** Ejercicio de las reglas aplicadas, para enlazar sus fuentes. */
  taxYear: number
}>()

const store = useSessionStore()
const current = computed(() => store.titularidad)

// Lo que el usuario escribe en el campo del porcentaje. Se aplica al salir
// del campo o con Intro, no a cada tecla: cada cambio recalcula el resumen.
const draft = ref('')
const draftError = ref(false)
watch(
  current,
  (t) => {
    draft.value = String(t.modo === 'separada' ? t.porcentaje : PORCENTAJE_POR_DEFECTO).replace(
      '.',
      ',',
    )
    draftError.value = false
  },
  { immediate: true },
)

function choose(modo: ModoTitularidad): void {
  if (modo !== 'separada') {
    store.setTitularidad({ modo, porcentaje: 100 })
    return
  }
  const p = parsePorcentaje(draft.value) ?? PORCENTAJE_POR_DEFECTO
  store.setTitularidad({ modo, porcentaje: p })
}

function applyDraft(): void {
  const p = parsePorcentaje(draft.value)
  if (p === null) {
    draftError.value = true
    return
  }
  draftError.value = false
  if (p !== current.value.porcentaje) store.setTitularidad({ modo: 'separada', porcentaje: p })
}

const status = computed(() => {
  const t = current.value
  if (t.modo === 'separada') {
    return `Cada titular declara su parte: todos los importes son el ${formatPorcentaje(t.porcentaje)} de la cuenta`
  }
  if (t.modo === 'conjunta') return 'Varios titulares, declaración conjunta: importes de la cuenta completa'
  return 'Un titular: importes de la cuenta completa'
})

const options: { modo: ModoTitularidad; label: string; detail: string }[] = [
  {
    modo: 'unico',
    label: 'Un solo titular',
    detail: 'Declaras todos los importes de la cuenta.',
  },
  {
    modo: 'conjunta',
    label: 'Varios titulares, declaración conjunta',
    detail: 'Todos los importes de la cuenta van en la misma declaración.',
  },
  {
    modo: 'separada',
    label: 'Varios titulares, cada uno presenta la suya',
    detail:
      'Cada uno declara su parte de los ingresos, las retenciones, los gastos y las ganancias o pérdidas.',
  },
]
</script>

<template>
  <details
    class="bg-white rounded-xl border group"
    :class="current.modo === 'separada' ? 'border-blue-300' : 'border-slate-200'"
  >
    <summary
      class="cursor-pointer list-none px-6 py-4 flex items-center justify-between gap-4 hover:bg-slate-50 rounded-xl"
    >
      <div class="flex items-center gap-2 flex-wrap">
        <Users
          class="w-5 h-5 shrink-0"
          :class="current.modo === 'separada' ? 'text-blue-600' : 'text-slate-400'"
        />
        <h3 class="text-xs font-medium text-slate-500 uppercase tracking-wide">
          <TermInfo
            text="Si la cuenta tiene varios titulares y cada uno presenta su declaración, cada uno declara su parte de todo lo que produce la cuenta."
            topic="titulares"
          >
            Titulares de la cuenta
          </TermInfo>
        </h3>
        <span
          class="text-sm"
          :class="current.modo === 'separada' ? 'text-blue-900 font-medium' : 'text-slate-600'"
          data-testid="titularidad-status"
          >{{ status }}</span
        >
      </div>
      <span class="text-xs text-slate-500 shrink-0 group-open:hidden">cambiar</span>
      <span class="text-xs text-slate-500 shrink-0 hidden group-open:inline">ocultar</span>
    </summary>

    <div class="px-6 pb-6 space-y-4">
      <fieldset class="space-y-2">
        <legend class="sr-only">Titulares de la cuenta y forma de declarar</legend>
        <label
          v-for="o in options"
          :key="o.modo"
          class="flex items-start gap-3 rounded-lg border p-3 cursor-pointer"
          :class="current.modo === o.modo ? 'border-blue-400 bg-blue-50' : 'border-slate-200 hover:bg-slate-50'"
        >
          <input
            type="radio"
            name="titularidad"
            class="mt-1"
            :value="o.modo"
            :checked="current.modo === o.modo"
            @change="choose(o.modo)"
          />
          <span>
            <span class="block text-sm font-medium text-slate-800">{{ o.label }}</span>
            <span class="block text-xs text-slate-600">{{ o.detail }}</span>
          </span>
        </label>
      </fieldset>

      <div v-if="current.modo === 'separada'" class="space-y-1">
        <label class="flex items-center gap-2 text-sm text-slate-700">
          Tu parte de la cuenta
          <input
            v-model="draft"
            type="text"
            inputmode="decimal"
            class="w-24 rounded border px-2 py-1 text-right font-mono"
            :class="draftError ? 'border-red-400' : 'border-slate-300'"
            aria-label="Tu parte de la cuenta, en porcentaje"
            @change="applyDraft"
            @keydown.enter.prevent="applyDraft"
          />
          %
        </label>
        <p v-if="draftError" class="text-xs text-red-700">
          Escribe un porcentaje mayor que 0 y como mucho 100 (p. ej. 50 o 33,33).
        </p>
        <p class="text-xs text-slate-500">
          Todo el resumen, la guía de Renta Web, la versión imprimible y los CSV salen ya con
          tu parte. Los tipos de cambio que introduzcas a mano siguen siendo los mismos.
        </p>
      </div>

      <p class="text-sm text-slate-700">
        Cada titular declara la parte que le corresponde de los ingresos, las retenciones y
        los gastos (art. 11 LIRPF). Esa parte depende de quién aportó el dinero, no de figurar
        en la cuenta: si sois matrimonio en gananciales, la mitad para cada uno, salvo que se
        justifique otra cuota. Si dudas qué parte te toca, consúltalo con un asesor.
      </p>
      <p class="text-xs text-slate-500">
        <FuenteLinks :ids="['manual-individualizacion', 'lirpf-art-11']" :tax-year="props.taxYear" />
      </p>
    </div>
  </details>
</template>
