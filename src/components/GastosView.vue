<script setup lang="ts">
import { computed } from 'vue'
import { AlertTriangle, Info } from 'lucide-vue-next'
import {
  getCountryName,
  type IrpfGastoAttribution,
  type IrpfGastoRow,
  type IrpfGastosDeducibles,
} from '@lib/rules'
import { formatEur } from '@utils/format'
import TermInfo from './TermInfo.vue'
import FuenteLinks from './FuenteLinks.vue'

const props = defineProps<{
  gastos: IrpfGastosDeducibles
  /** Ejercicio de las reglas aplicadas, para enlazar las fuentes de ese año. */
  taxYear?: number
}>()

const custodia = computed(() => props.gastos.custodia)
const adr = computed(() => props.gastos.adr)

const allRows = computed<IrpfGastoRow[]>(() =>
  [...custodia.value.rows, ...adr.value.rows].sort(
    (a, b) => a.date.localeCompare(b.date) || a.rowIndex - b.rowIndex,
  ),
)

/** Comisiones de custodia con euros calculados (las que suman). */
const custodyComputable = computed(
  () => custodia.value.rows.length - custodia.value.rowsExcludedMissingFx,
)

const unknownCount = computed(
  () =>
    custodia.value.rows.filter((r) => r.attribution === 'unknown' && !r.hasMissingFx)
      .length,
)

function formatAmount(amount: number, currency: string): string {
  return `${amount.toLocaleString('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`
}

const ATTRIBUTION: Record<IrpfGastoAttribution, string> = {
  foreign: 'extranjero',
  spain: 'España',
  unknown: 'sin identificar',
}

function rowClasses(r: IrpfGastoRow): string {
  if (r.hasMissingFx) return 'bg-red-50/60'
  if (r.feeType === 'adr-fee') return 'bg-amber-50/40'
  return ''
}
</script>

<template>
  <section class="bg-white rounded-xl border border-slate-200 p-6">
    <h3 class="text-xs font-medium text-slate-500 uppercase tracking-wide">
      <TermInfo
        text="Lo que cobra el broker o el banco por custodiar y administrar tus valores. Es el único gasto que se puede restar de dividendos e intereses (art. 26.1.a LIRPF)."
        topic="gastos-custodia"
      >
        Gastos de administración y depósito (base del ahorro)
      </TermInfo>
    </h3>
    <div class="mt-3 flex items-baseline gap-3 flex-wrap">
      <span class="text-xs bg-slate-900 text-white px-2 py-0.5 rounded font-mono">
        Casilla {{ gastos.casilla }}
      </span>
      <span class="text-sm text-slate-700">{{ gastos.label }}</span>
    </div>
    <p class="text-xs text-slate-500 mt-1">{{ gastos.casillaNote }}</p>

    <div class="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div class="bg-slate-50 rounded-lg p-4">
        <div class="text-xs text-slate-500 mb-1">Gastos deducibles (custodia)</div>
        <div class="text-2xl font-semibold tabular-nums">
          {{ formatEur(custodia.totalEur) }}
        </div>
        <div class="text-xs text-slate-500 mt-1">
          {{ custodyComputable }}
          {{ custodyComputable === 1 ? 'comisión' : 'comisiones' }} del ejercicio
        </div>
      </div>
      <div class="bg-slate-50 rounded-lg p-4">
        <div class="text-xs text-slate-500 mb-1">
          <TermInfo
            text="Parte de los gastos de custodia que corresponde a valores extranjeros (o a comisiones que no dicen de qué valor son). Renta Web pide el rendimiento NETO obtenido en el extranjero, así que se restan de los dividendos extranjeros en la deducción por doble imposición."
            topic="gastos-custodia"
          >
            De ellos, atribuidos a valores extranjeros
          </TermInfo>
        </div>
        <div class="text-2xl font-semibold tabular-nums">
          {{ formatEur(gastos.atribuidosExtranjeroEur) }}
        </div>
        <div class="text-xs text-slate-500 mt-1">
          Minoran los rendimientos netos del extranjero (doble imposición)
        </div>
      </div>
      <div
        v-if="adr.rows.length > 0"
        class="bg-amber-50 border border-amber-200 rounded-lg p-4"
      >
        <div class="text-xs text-amber-700 mb-1">
          <TermInfo
            text="Comisiones que cobra el banco depositario de un ADR por custodiar las acciones subyacentes. Pueden encajar como gasto de administración y depósito, pero es interpretable."
            topic="gastos-custodia"
          >
            Comisiones de ADR · posible gasto deducible
          </TermInfo>
        </div>
        <div class="text-2xl font-semibold tabular-nums text-amber-900">
          {{ formatEur(adr.totalEur) }}
        </div>
        <div class="text-xs text-amber-800 mt-1">
          <strong>No sumadas</strong> a la casilla {{ gastos.casilla }}. Consulta con un
          asesor.
          <template v-if="adr.rowsExcludedMissingFx > 0">
            Además, {{ adr.rowsExcludedMissingFx }} sin tipo de cambio:
            <span v-for="(p, i) in adr.pendingFx" :key="p.currency" class="tabular-nums">
              {{ i > 0 ? ' · ' : '' }}{{ formatAmount(p.amount, p.currency) }}
            </span>
          </template>
        </div>
      </div>
    </div>

    <div
      v-if="custodia.rowsExcludedMissingFx > 0"
      class="mt-4 flex items-start gap-3 bg-red-50 border border-red-300 rounded-lg p-3"
      role="alert"
    >
      <AlertTriangle class="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
      <div class="text-sm">
        <div class="font-medium text-red-900">
          Total incompleto: {{ custodia.rowsExcludedMissingFx }}
          {{ custodia.rowsExcludedMissingFx === 1 ? 'comisión' : 'comisiones' }} sin tipo
          de cambio
        </div>
        <ul class="mt-1 text-red-900 tabular-nums">
          <li v-for="p in custodia.pendingFx" :key="p.currency">
            {{ formatAmount(p.amount, p.currency) }} en {{ p.count }}
            {{ p.count === 1 ? 'comisión' : 'comisiones' }}
          </li>
        </ul>
        <div class="text-red-800 mt-1">
          El BCE no publica tipo de cambio para esa divisa o fecha, así que su importe en
          euros no se puede calcular. <strong>No están sumadas en el total.</strong>
          Introduce el tipo de cambio oficial de cada fecha en «Tipos de cambio que faltan»,
          al principio del resumen, y la app las sumará aquí y en la doble imposición.
        </div>
      </div>
    </div>

    <div
      v-if="unknownCount > 0"
      class="mt-3 flex items-start gap-3 bg-blue-50 border border-blue-100 rounded-lg p-3"
    >
      <Info class="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />
      <div class="text-sm text-slate-800">
        {{ unknownCount }}
        {{ unknownCount === 1 ? 'comisión no indica' : 'comisiones no indican' }} a qué
        valor corresponde{{ unknownCount === 1 ? '' : 'n' }}. Se
        {{ unknownCount === 1 ? 'trata' : 'tratan' }} como de valores extranjeros: es el
        criterio prudente, porque solo puede rebajar la deducción por doble imposición. Si
        sabes que son de valores españoles, el rendimiento neto del extranjero sería algo
        mayor; consúltalo con un asesor.
      </div>
    </div>

    <div
      v-if="gastos.eventsOutsideYear > 0"
      class="mt-3 flex items-start gap-3 bg-blue-50 border border-blue-100 rounded-lg p-3"
    >
      <Info class="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />
      <div class="text-sm text-slate-800">
        {{ gastos.eventsOutsideYear }}
        {{ gastos.eventsOutsideYear === 1 ? 'comisión' : 'comisiones' }} con fecha fuera
        del ejercicio no se {{ gastos.eventsOutsideYear === 1 ? 'ha' : 'han' }} tenido en
        cuenta.
      </div>
    </div>

    <details class="mt-4 group">
      <summary
        class="cursor-pointer list-none text-xs font-medium text-slate-500 uppercase tracking-wide hover:text-slate-700 select-none flex items-center justify-between"
      >
        <span>Detalle línea a línea ({{ allRows.length }})</span>
        <span class="group-open:hidden">mostrar</span>
        <span class="hidden group-open:inline">ocultar</span>
      </summary>

      <div class="mt-3 overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="text-xs text-slate-500 uppercase border-b border-slate-200">
              <th class="text-left py-2 pr-4">Fecha</th>
              <th class="text-left pr-4">Concepto</th>
              <th class="text-left pr-4">Valor</th>
              <th class="text-right pr-4">Importe</th>
              <th class="text-right pr-4">EUR</th>
              <th class="text-left pr-4">Atribución</th>
              <th class="text-left">Origen</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="r in allRows" :key="r.eventId" :class="rowClasses(r)">
              <td class="py-2 pr-4 font-mono text-xs tabular-nums">{{ r.date }}</td>
              <td class="pr-4">
                <div class="text-xs text-slate-900">{{ r.description }}</div>
                <span
                  v-if="r.feeType === 'adr-fee'"
                  class="inline-flex items-center gap-1 text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full text-[10px] mt-0.5"
                  title="Posible gasto deducible: no se suma al total"
                >
                  ADR · no suma
                </span>
              </td>
              <td class="pr-4">
                <div v-if="r.symbol" class="font-medium">{{ r.symbol }}</div>
                <div v-if="r.isin" class="text-[10px] text-slate-400 font-mono">
                  {{ r.isin }}
                  <span v-if="r.country" class="ml-1">· {{ getCountryName(r.country) }}</span>
                </div>
                <span v-if="!r.symbol" class="text-slate-400">—</span>
              </td>
              <td class="text-right pr-4 tabular-nums whitespace-nowrap">
                {{ formatAmount(r.amount, r.currency) }}
              </td>
              <td class="text-right pr-4 tabular-nums whitespace-nowrap">
                <span v-if="!r.hasMissingFx">{{ formatEur(r.eur) }}</span>
                <span
                  v-else
                  class="inline-flex items-center gap-1 text-red-700 bg-red-100 px-2 py-0.5 rounded-full text-xs"
                  title="Sin tipo de cambio BCE: fuera de los totales"
                >
                  <AlertTriangle class="w-3 h-3" /> sin tipo de cambio
                </span>
                <span
                  v-if="r.fxManual"
                  class="ml-1 text-[10px] text-violet-800 bg-violet-100 px-1.5 py-0.5 rounded-full"
                  title="Convertido con un tipo de cambio introducido a mano"
                  >manual</span
                >
              </td>
              <td class="pr-4 text-xs text-slate-600">{{ ATTRIBUTION[r.attribution] }}</td>
              <td class="text-xs text-slate-500 font-mono whitespace-nowrap">
                {{ r.section }} · fila {{ r.rowIndex + 1 }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>

    <p class="text-xs text-slate-400 mt-4">
      Solo cuentan las comisiones que el Informe de Actividad clasifica como custodia. Las
      comisiones de compraventa no van aquí: ya forman parte de los valores de adquisición
      y transmisión de las plusvalías. Los intereses de margen y otras tarifas no son
      deducibles.
      <FuenteLinks :ids="['lirpf-art-26', 'manual-gastos']" :tax-year="taxYear" />
    </p>
  </section>
</template>
