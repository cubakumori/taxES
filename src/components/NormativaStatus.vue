<script setup lang="ts">
import { computed } from 'vue'
import { AlertTriangle, BookOpen, ExternalLink } from 'lucide-vue-next'
import { checkRulesFreshness, getNormativa, getRulesVersion } from '@lib/rules'

/**
 * - `alert`: solo se pinta si la app está atrasada respecto al calendario.
 * - `compact`: una línea con el ejercicio y la fecha de comprobación (+ aviso).
 * - `full`: además, la lista de fuentes oficiales y por qué no se actualiza sola.
 *
 * `taxYear`: ejercicio de las reglas aplicadas a un resumen
 * (`summary.motorReglasEjercicio`); sin él, las del motor más reciente.
 */
const props = withDefaults(
  defineProps<{ variant?: 'alert' | 'compact' | 'full'; taxYear?: number }>(),
  { variant: 'compact', taxYear: undefined },
)

const normativa = computed(() => getNormativa(props.taxYear))
const rulesVersion = computed(() => getRulesVersion(props.taxYear))
const freshness = computed(() => checkRulesFreshness(new Date()))

const verifiedOnLabel = computed(() =>
  new Date(`${normativa.value.verifiedOn}T00:00:00`).toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }),
)

const MANUALES_AEAT =
  'https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos.html'

const showAlert = computed(() => freshness.value.outdated)
const showBody = computed(() => props.variant !== 'alert')
</script>

<template>
  <div v-if="showAlert || showBody" class="space-y-3">
    <div
      v-if="showAlert"
      class="flex items-start gap-3 bg-amber-50 border border-amber-300 rounded-lg p-4 text-sm text-amber-900"
      role="alert"
    >
      <AlertTriangle class="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
      <div>
        <strong>Reglas fiscales del ejercicio {{ freshness.rulesTaxYear }}.</strong>
        El último ejercicio cerrado es el {{ freshness.latestClosedTaxYear }} y las casillas,
        los límites o los criterios pueden haber cambiado. Antes de declarar el
        {{ freshness.latestClosedTaxYear }}, comprueba si hay una versión de taxES
        actualizada y contrasta las cifras con el
        <a
          :href="MANUALES_AEAT"
          target="_blank"
          rel="noopener"
          class="underline hover:no-underline"
          >Manual Práctico de Renta {{ freshness.latestClosedTaxYear }}</a
        >
        y con la Orden del modelo 100 de ese ejercicio en el BOE.
      </div>
    </div>

    <p v-if="variant === 'compact'" class="text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
      <BookOpen class="w-3.5 h-3.5 shrink-0" />
      Normativa aplicada: IRPF {{ normativa.taxYear }}, comprobada el {{ verifiedOnLabel }}
      contra las fuentes oficiales.
      <RouterLink to="/conceptos#normativa" class="text-blue-600 hover:underline"
        >Ver fuentes</RouterLink
      >
    </p>

    <div v-else-if="variant === 'full'" class="space-y-3">
      <p>
        taxES aplica las reglas del <strong>IRPF {{ normativa.taxYear }}</strong> (motor
        <code class="font-mono text-xs bg-slate-100 px-1 rounded">{{ rulesVersion }}</code>),
        comprobadas por última vez el <strong>{{ verifiedOnLabel }}</strong> contra estas
        fuentes oficiales:
      </p>
      <ul class="space-y-1.5 text-sm">
        <li v-for="s in normativa.sources" :key="s.url">
          <a
            :href="s.url"
            target="_blank"
            rel="noopener"
            class="inline-flex items-center gap-1 text-blue-600 hover:underline"
          >
            {{ s.label }}
            <ExternalLink class="w-3.5 h-3.5 shrink-0" />
          </a>
          <span class="text-slate-500"> · {{ s.usedFor }}</span>
        </li>
      </ul>
    </div>
  </div>
</template>
