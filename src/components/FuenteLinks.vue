<script setup lang="ts">
import { computed } from 'vue'
import { getFuente, type FuenteId } from '@lib/rules'

/**
 * «Fuentes: A · B · C.» con los enlaces oficiales del registro de normativa
 * (`src/lib/rules/normativa.ts`). Los títulos y las URLs llevan el ejercicio,
 * así que viven allí y no en cada vista.
 */
const props = defineProps<{
  ids: FuenteId[]
  /** Ejercicio de las reglas (`summary.motorReglasEjercicio`); por defecto, el más reciente. */
  taxYear?: number
}>()

const fuentes = computed(() => props.ids.map((id) => getFuente(id, props.taxYear)))
</script>

<template>
  <span>
    {{ fuentes.length > 1 ? 'Fuentes' : 'Fuente' }}:
    <template v-for="(f, i) in fuentes" :key="f.id">
      <template v-if="i > 0"> · </template>
      <a :href="f.url" target="_blank" rel="noopener" class="text-blue-600 hover:underline">{{
        f.label
      }}</a>
    </template>.
  </span>
</template>
