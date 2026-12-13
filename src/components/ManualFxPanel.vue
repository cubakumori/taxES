<script setup lang="ts">
import { computed, reactive } from 'vue'
import { AlertTriangle, Check } from 'lucide-vue-next'
import { type FxToEnter, type FxUseKind, manualFxKey, parseUnitsPerEur } from '@lib/fx/manual'
import { useSessionStore } from '@stores/session'
import { formatEur } from '@utils/format'
import TermInfo from './TermInfo.vue'

const store = useSessionStore()

/** A partir de cuántas fechas la lista de una divisa se muestra plegada. */
const FOLD_AFTER = 8

const items = computed(() => store.fxToEnter)
const pendingCount = computed(() => items.value.filter((i) => !i.rate).length)

interface CurrencyGroup {
  currency: string
  items: FxToEnter[]
  pendingDates: string[]
  pendingAmount: number
}

const groups = computed<CurrencyGroup[]>(() => {
  const map = new Map<string, CurrencyGroup>()
  for (const i of items.value) {
    const g =
      map.get(i.currency) ??
      ({ currency: i.currency, items: [], pendingDates: [], pendingAmount: 0 } as CurrencyGroup)
    g.items.push(i)
    if (!i.rate) {
      g.pendingDates.push(i.date)
      g.pendingAmount += i.totalAmount
    }
    map.set(i.currency, g)
  }
  return [...map.values()].sort((a, b) => a.currency.localeCompare(b.currency))
})

/** Texto de cada campo: por (divisa, fecha), o `ALL|divisa` para el relleno masivo. */
const drafts = reactive<Record<string, string>>({})
const errors = reactive<Record<string, string>>({})

const KIND: Record<FxUseKind, string> = {
  venta: 'venta',
  compra: 'compra (coste FIFO)',
  custodia: 'custodia',
  adr: 'ADR',
  interes: 'interés',
}

const INVALID = 'Escribe un número mayor que 0, p. ej. 34,12'

function keyOf(i: FxToEnter): string {
  return manualFxKey(i.currency, i.date)
}

function allKey(currency: string): string {
  return `ALL|${currency}`
}

function formatNumber(n: number, max = 2): string {
  return n.toLocaleString('es-ES', {
    minimumFractionDigits: Math.min(2, max),
    maximumFractionDigits: max,
  })
}

function draftOf(i: FxToEnter): string {
  const k = keyOf(i)
  if (drafts[k] !== undefined) return drafts[k]
  return i.rate ? formatNumber(i.rate.unitsPerEur, 6) : ''
}

function onInput(key: string, value: string): void {
  drafts[key] = value
  delete errors[key]
}

function save(i: FxToEnter): void {
  const k = keyOf(i)
  const value = parseUnitsPerEur(draftOf(i))
  if (value === null || !store.setManualFxRate(i.currency, i.date, value)) {
    errors[k] = INVALID
    return
  }
  delete drafts[k]
  delete errors[k]
}

function saveAll(g: CurrencyGroup): void {
  const k = allKey(g.currency)
  const value = parseUnitsPerEur(drafts[k] ?? '')
  if (value === null || !store.setManualFxRateForDates(g.currency, g.pendingDates, value)) {
    errors[k] = INVALID
    return
  }
  delete drafts[k]
  delete errors[k]
}

function remove(i: FxToEnter): void {
  store.removeManualFxRate(i.currency, i.date)
  delete drafts[keyOf(i)]
  delete errors[keyOf(i)]
}

function usesText(i: FxToEnter): string {
  const counts = new Map<FxUseKind, number>()
  for (const u of i.uses) counts.set(u.kind, (counts.get(u.kind) ?? 0) + 1)
  return [...counts].map(([k, n]) => (n > 1 ? `${n} × ${KIND[k]}` : KIND[k])).join(', ')
}
</script>

<template>
  <details
    v-if="items.length > 0"
    class="bg-white rounded-xl border group"
    :class="pendingCount > 0 ? 'border-red-300' : 'border-slate-200'"
    :open="pendingCount > 0"
  >
    <summary
      class="cursor-pointer list-none p-6 flex items-center justify-between gap-4 hover:bg-slate-50 rounded-xl"
    >
      <div class="flex items-center gap-2 flex-wrap">
        <AlertTriangle v-if="pendingCount > 0" class="w-5 h-5 text-red-600 shrink-0" />
        <Check v-else class="w-5 h-5 text-emerald-600 shrink-0" />
        <h3 class="text-xs font-medium text-slate-500 uppercase tracking-wide">
          <TermInfo
            text="Importes en divisas o fechas para las que el BCE no publica tipo de cambio. Sin tipo no se pueden pasar a euros y quedan fuera de los totales."
            topic="divisas"
          >
            {{ pendingCount > 0 ? 'Tipos de cambio que faltan' : 'Tipos de cambio introducidos a mano' }}
          </TermInfo>
        </h3>
        <span v-if="pendingCount > 0" class="text-sm text-red-800">
          {{ pendingCount }} {{ pendingCount === 1 ? 'fecha' : 'fechas' }} sin tipo: los importes
          afectados no están en los totales
        </span>
        <span v-else class="text-sm text-slate-600">
          {{ items.length }} {{ items.length === 1 ? 'tipo' : 'tipos' }}
        </span>
      </div>
      <span class="text-xs text-slate-500 shrink-0 group-open:hidden">mostrar</span>
      <span class="text-xs text-slate-500 shrink-0 hidden group-open:inline">ocultar</span>
    </summary>

    <div class="px-6 pb-6 space-y-6">
      <p class="text-sm text-slate-700">
        Escribe, para cada fecha, cuántas unidades de la divisa valía
        <strong>1 euro</strong> (el formato en que publica sus tipos el BCE). Usa un tipo
        oficial de ese día y guarda de dónde lo sacaste: la app no puede comprobarlo. Si no
        sabes qué fuente usar, consúltalo con un asesor.
      </p>

      <section v-for="g in groups" :key="g.currency">
        <div class="flex items-baseline justify-between gap-3 flex-wrap border-b border-slate-200 pb-2">
          <h4 class="text-sm font-semibold">
            {{ g.currency }}
            <span class="font-normal text-slate-500">
              · {{ g.items.length }} {{ g.items.length === 1 ? 'fecha' : 'fechas' }}
              <template v-if="g.pendingDates.length > 0">
                · {{ g.pendingDates.length }} sin tipo ({{ formatNumber(g.pendingAmount) }}
                {{ g.currency }})
              </template>
            </span>
          </h4>
        </div>

        <!-- Relleno masivo: solo con varias fechas pendientes -->
        <div
          v-if="g.pendingDates.length > 1"
          class="mt-3 bg-slate-50 border border-slate-200 rounded-lg p-3"
        >
          <form class="flex items-center gap-2 flex-wrap" @submit.prevent="saveAll(g)">
            <label class="text-xs text-slate-600" :for="`fx-all-${g.currency}`">
              Mismo tipo para las {{ g.pendingDates.length }} fechas sin tipo: 1 EUR =
            </label>
            <input
              :id="`fx-all-${g.currency}`"
              :value="drafts[allKey(g.currency)] ?? ''"
              inputmode="decimal"
              autocomplete="off"
              class="w-28 px-2 py-1 border rounded text-right tabular-nums bg-white"
              :class="errors[allKey(g.currency)] ? 'border-red-400' : 'border-slate-300'"
              @input="onInput(allKey(g.currency), ($event.target as HTMLInputElement).value)"
            />
            <span class="text-xs text-slate-500">{{ g.currency }}</span>
            <button
              type="submit"
              class="px-2 py-1 text-xs rounded border border-slate-300 bg-white hover:bg-slate-100"
            >
              Aplicar
            </button>
          </form>
          <div v-if="errors[allKey(g.currency)]" class="text-xs text-red-700 mt-1" role="alert">
            {{ errors[allKey(g.currency)] }}
          </div>
          <p class="text-xs text-slate-500 mt-2">
            Es una aproximación: el criterio es el tipo de cada día. Puede valer para muchos
            cargos pequeños (p. ej. custodia diaria), pero es tu decisión; si dudas, consúltalo
            con un asesor. Después puedes corregir cualquier fecha suelta.
          </p>
        </div>

        <details class="mt-3 group/dates" :open="g.items.length <= FOLD_AFTER">
          <summary
            v-if="g.items.length > FOLD_AFTER"
            class="cursor-pointer list-none text-xs text-slate-500 hover:text-slate-800 select-none"
          >
            <span class="group-open/dates:hidden">Ver las {{ g.items.length }} fechas</span>
            <span class="hidden group-open/dates:inline">Ocultar las fechas</span>
          </summary>
          <div class="overflow-x-auto">
            <table class="w-full text-sm">
              <thead>
                <tr class="text-xs text-slate-500 uppercase border-b border-slate-200">
                  <th class="text-left py-2 pr-4">Fecha</th>
                  <th class="text-left pr-4">Afecta a</th>
                  <th class="text-right pr-4">Importe</th>
                  <th class="text-left pr-4">Tipo de cambio</th>
                  <th class="text-right">En euros</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                <tr v-for="i in g.items" :key="keyOf(i)" class="align-top">
                  <td class="py-2 pr-4 font-mono text-xs tabular-nums whitespace-nowrap">
                    {{ i.date }}
                  </td>
                  <td class="py-2 pr-4">
                    <div class="text-xs text-slate-900">{{ usesText(i) }}</div>
                    <div
                      v-for="u in i.uses"
                      :key="u.eventId"
                      class="text-[10px] text-slate-500 truncate max-w-xs"
                      :title="u.label"
                    >
                      {{ u.label }}
                    </div>
                  </td>
                  <td class="py-2 pr-4 text-right tabular-nums whitespace-nowrap">
                    {{ formatNumber(i.totalAmount) }} {{ i.currency }}
                  </td>
                  <td class="py-2 pr-4">
                    <form
                      class="flex items-center gap-2 whitespace-nowrap"
                      @submit.prevent="save(i)"
                    >
                      <label class="text-xs text-slate-500" :for="`fx-${keyOf(i)}`">1 EUR =</label>
                      <input
                        :id="`fx-${keyOf(i)}`"
                        :value="draftOf(i)"
                        inputmode="decimal"
                        autocomplete="off"
                        class="w-28 px-2 py-1 border rounded text-right tabular-nums"
                        :class="errors[keyOf(i)] ? 'border-red-400' : 'border-slate-300'"
                        :aria-invalid="errors[keyOf(i)] ? 'true' : 'false'"
                        @input="onInput(keyOf(i), ($event.target as HTMLInputElement).value)"
                      />
                      <span class="text-xs text-slate-500">{{ i.currency }}</span>
                      <button
                        type="submit"
                        class="px-2 py-1 text-xs rounded border border-slate-300 hover:bg-slate-50"
                      >
                        Guardar
                      </button>
                      <button
                        v-if="i.rate"
                        type="button"
                        class="px-2 py-1 text-xs rounded text-slate-500 hover:text-red-700 hover:bg-red-50"
                        @click="remove(i)"
                      >
                        Quitar
                      </button>
                    </form>
                    <div v-if="errors[keyOf(i)]" class="text-xs text-red-700 mt-1" role="alert">
                      {{ errors[keyOf(i)] }}
                    </div>
                  </td>
                  <td class="py-2 text-right tabular-nums whitespace-nowrap">
                    <span v-if="i.rate">{{ formatEur(i.totalAmount / i.rate.unitsPerEur) }}</span>
                    <span
                      v-else
                      class="inline-flex items-center gap-1 text-red-700 bg-red-100 px-2 py-0.5 rounded-full text-xs"
                    >
                      pendiente
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <p class="text-xs text-slate-500">
        Los tipos se guardan en este navegador y sirven para todas tus sesiones (un tipo es de
        una fecha, no de un ejercicio). Los importes convertidos con ellos llevan la marca
        «manual» en el detalle y en los CSV, y el export de la sesión los incluye.
      </p>
    </div>
  </details>
</template>
