<script setup lang="ts">
import { computed } from 'vue'
import { AlertTriangle, Info } from 'lucide-vue-next'
import type { IrpfInteresRow, IrpfIntereses } from '@lib/rules'
import { formatEur } from '@utils/format'
import TermInfo from './TermInfo.vue'
import FuenteLinks from './FuenteLinks.vue'

const props = defineProps<{
  intereses: IrpfIntereses
  /** Ejercicio de las reglas aplicadas, para enlazar las fuentes de ese año. */
  taxYear?: number
}>()

const computableCount = computed(
  () => props.intereses.rows.length - props.intereses.rowsExcludedMissingFx,
)

function formatAmount(amount: number, currency: string): string {
  return `${amount.toLocaleString('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`
}

const SOURCE: Record<IrpfInteresRow['source'], string> = {
  'cash-account': 'saldo de la cuenta',
  margin: 'margen',
  'bond-coupon': 'cupón de bono',
  other: 'otros',
}
</script>

<template>
  <section class="bg-white rounded-xl border border-slate-200 p-6">
    <h3 class="text-xs font-medium text-slate-500 uppercase tracking-wide">
      <TermInfo
        text="Lo que te paga el broker por el saldo de la cuenta (y los cupones de bonos). Es un rendimiento del capital mobiliario de la base del ahorro, como los dividendos, pero va en su propia casilla."
        topic="intereses"
      >
        Intereses (base del ahorro)
      </TermInfo>
    </h3>
    <div class="mt-3 flex items-baseline gap-3 flex-wrap">
      <span class="text-xs bg-slate-900 text-white px-2 py-0.5 rounded font-mono">
        Casilla {{ intereses.casilla }}
      </span>
      <span class="text-sm text-slate-700">{{ intereses.label }}</span>
    </div>
    <p class="text-xs text-slate-500 mt-1">{{ intereses.casillaNote }}</p>

    <div class="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div class="bg-slate-50 rounded-lg p-4">
        <div class="text-xs text-slate-500 mb-1">
          <TermInfo
            text="Suma en euros de los intereses cobrados en el ejercicio, al tipo de cambio del BCE del día de cada abono."
            topic="intereses"
          >
            Ingresos íntegros
          </TermInfo>
        </div>
        <div class="text-2xl font-semibold tabular-nums">
          {{ formatEur(intereses.ingresosIntegros) }}
        </div>
        <div class="text-xs text-slate-500 mt-1">
          {{ computableCount }} {{ computableCount === 1 ? 'abono sumado' : 'abonos sumados' }}
        </div>
      </div>
      <div class="bg-slate-50 rounded-lg p-4">
        <div class="text-xs text-slate-500 mb-1">
          <TermInfo
            text="Solo las retenciones practicadas en España. IBKR no las practica, así que es 0."
            topic="intereses"
          >
            Retenciones (España)
          </TermInfo>
        </div>
        <div class="text-2xl font-semibold tabular-nums">
          {{ formatEur(intereses.retenciones) }}
        </div>
      </div>
    </div>

    <div
      v-if="intereses.rowsExcludedMissingFx > 0"
      class="mt-4 flex items-start gap-3 bg-red-50 border border-red-300 rounded-lg p-3"
      role="alert"
    >
      <AlertTriangle class="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
      <div class="text-sm">
        <div class="font-medium text-red-900">
          Total incompleto: {{ intereses.rowsExcludedMissingFx }}
          {{ intereses.rowsExcludedMissingFx === 1 ? 'interés' : 'intereses' }} sin tipo de
          cambio
        </div>
        <ul class="mt-1 text-red-900 tabular-nums">
          <li v-for="p in intereses.pendingFx" :key="p.currency">
            {{ formatAmount(p.amount, p.currency) }} en {{ p.count }}
            {{ p.count === 1 ? 'abono' : 'abonos' }}
          </li>
        </ul>
        <div class="text-red-800 mt-1">
          El BCE no publica tipo de cambio para esa divisa o fecha.
          <strong>No {{ intereses.rowsExcludedMissingFx === 1 ? 'está sumado' : 'están sumados' }}.</strong>
          Introduce el tipo de cambio oficial de cada fecha en «Tipos de cambio que faltan»,
          al principio del resumen, y la app {{ intereses.rowsExcludedMissingFx === 1 ? 'lo' : 'los' }}
          sumará.
        </div>
      </div>
    </div>

    <div
      v-if="intereses.eventsOutsideYear > 0"
      class="mt-3 flex items-start gap-3 bg-blue-50 border border-blue-100 rounded-lg p-3"
    >
      <Info class="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />
      <div class="text-sm text-slate-800">
        {{ intereses.eventsOutsideYear }}
        {{ intereses.eventsOutsideYear === 1 ? 'interés abonado' : 'intereses abonados' }}
        fuera del ejercicio no se {{ intereses.eventsOutsideYear === 1 ? 'ha' : 'han' }}
        sumado. IBKR abona a primeros de mes los intereses del mes anterior, así que los de
        diciembre aparecen en el extracto del año siguiente.
      </div>
    </div>

    <details class="mt-4 group">
      <summary
        class="cursor-pointer list-none text-xs font-medium text-slate-500 uppercase tracking-wide hover:text-slate-700 select-none flex items-center justify-between"
      >
        <span>Detalle línea a línea ({{ intereses.rows.length }})</span>
        <span class="group-open:hidden">mostrar</span>
        <span class="hidden group-open:inline">ocultar</span>
      </summary>

      <div class="mt-3 overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="text-xs text-slate-500 uppercase border-b border-slate-200">
              <th class="text-left py-2 pr-4">Fecha de abono</th>
              <th class="text-left pr-4">Concepto</th>
              <th class="text-right pr-4">Importe</th>
              <th class="text-right pr-4">EUR</th>
              <th class="text-left">Origen</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="r in intereses.rows" :key="r.eventId">
              <td class="py-2 pr-4 font-mono text-xs tabular-nums">{{ r.date }}</td>
              <td class="pr-4">
                <div class="text-xs text-slate-900">{{ r.description }}</div>
                <div class="text-[10px] text-slate-400">{{ SOURCE[r.source] }}</div>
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
              <td class="text-xs text-slate-500 font-mono whitespace-nowrap">
                {{ r.section }} · fila {{ r.rowIndex + 1 }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>

    <p class="text-xs text-slate-400 mt-4">
      Los intereses que pagas (saldo deudor, margen, tipos negativos) no son deducibles: no
      se restan de los cobrados. Tampoco entran en la deducción por doble imposición, que
      solo cubre la renta gravada en el extranjero.
      <FuenteLinks :ids="['ayuda-intereses', 'lirpf-art-25', 'lirpf-art-14']" :tax-year="taxYear" />
    </p>
  </section>
</template>
