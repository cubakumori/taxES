/**
 * Estado de la sesión y persistencia multi-sesión vía IndexedDB.
 *
 * Cada sesión se identifica por `(taxYear, accountId)`. Cargar un nuevo
 * archivo que cambie esa clave crea automáticamente una nueva sesión; cargar
 * uno que la mantenga actualiza la existente. El usuario puede conmutar entre
 * sesiones guardadas desde la UI sin reuploadear los CSV.
 *
 * Export/import de sesiones completas como JSON (incluye ambos docs). La
 * importación va en dos pasos —leer/validar y aplicar— para que la UI pueda
 * pedir confirmación antes de sustituir una sesión guardada.
 *
 * Los tipos de cambio introducidos a mano (`@lib/fx/manual`) son una lista
 * única para toda la app; se aplican sobre una copia de los documentos justo
 * antes del motor de reglas.
 */

import { defineStore } from 'pinia'
import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import { z } from 'zod'
// Imports por fichero, no por el barrel `@lib/parser`: el parser del Informe
// de Actividad arrastra el histórico de tipos BCE (~0,7 MB) y se carga bajo
// demanda en `loadFile`. Un import estático desde el barrel lo metería de
// vuelta en el bundle inicial.
import { detectIbkrFileType, type IbkrFileType } from '@lib/parser/ibkr/detect'
import { parseIbkrDividendReport } from '@lib/parser/ibkr/dividend-report'
import {
  type MergedStatementDocument,
  mergeIbkrStatements,
} from '@lib/parser/merge'
import { validateStatementDocument } from '@lib/parser/schema'
import type { StatementDocument } from '@lib/parser/types'
import {
  decryptEnvelope,
  encryptJsonToEnvelope,
  isEncryptedEnvelope,
} from '@lib/crypto/envelope'
import {
  buildDividendsDetailCsv,
  buildGastosCsv,
  buildInteresesCsv,
  buildPlusvaliasCsv,
  buildSummaryByCountryCsv,
} from '@lib/export/session-csv'
import {
  applyManualFx,
  collectFxToEnter,
  type FxToEnter,
  isValidManualFxRate,
  isValidUnitsPerEur,
  type ManualFxRate,
  manualFxKey,
  mergeManualFxRates,
  missingFxKeys,
} from '@lib/fx/manual'
import {
  applyOwnershipShare,
  applyRules,
  isValidTitularidad,
  ownershipShare,
  TITULARIDAD_UNICA,
  type IrpfSummary,
  type Titularidad,
} from '@lib/rules'
import { loadManualFxRates, saveManualFxRates } from '@lib/storage/manual-fx'
import {
  deleteSession as dbDeleteSession,
  getActiveSessionId,
  listSessions as dbListSessions,
  loadSession as dbLoadSession,
  makeSessionId,
  makeSessionLabel,
  migrateFromLocalStorage,
  saveSession as dbSaveSession,
  setActiveSessionId,
  type StoredSession,
} from '@lib/storage/sessions'

/** Tamaño máximo de un extracto CSV o de un archivo de sesión importado. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024

/** Contenido de un export de sesión en claro (también el interior de un backup cifrado). */
export interface SessionExportPayload {
  app: 'taxES'
  v: 1
  exportedAt: string
  dividendDoc: StatementDocument | null
  activityDoc: StatementDocument | null
  fileName: string | null
  lastFileType: IbkrFileType | null
  /**
   * Tipos de cambio introducidos a mano que usan los extractos de la sesión.
   * Opcional: los exports anteriores no lo traen, y una versión antigua de
   * taxES lo ignora al importar.
   */
  manualFx?: ManualFxRate[]
  /**
   * Titulares de la cuenta y forma de declarar. Opcional: solo se exporta con
   * varios titulares, y los exports anteriores no lo traen.
   */
  titularidad?: Titularidad
}

/**
 * Sesión leída y validada de un archivo, todavía SIN aplicar. La UI la usa
 * para pedir confirmación cuando importar sustituiría una sesión guardada.
 */
export interface SessionImportCandidate {
  payload: SessionExportPayload
  /** Etiqueta de la sesión resultante, o `null` si no se puede identificar. */
  label: string | null
  /** Sesión ya guardada con la misma clave `(ejercicio, cuenta)`, si la hay. */
  replaces: StoredSession | null
}

// Forma exterior del export. Los documentos se validan aparte, evento a
// evento, con `validateStatementDocument` para poder decir qué campo falla.
const sessionExportShape = z.object({
  app: z.literal('taxES'),
  v: z.literal(1),
  exportedAt: z.string(),
  dividendDoc: z.unknown(),
  activityDoc: z.unknown(),
  fileName: z.string().nullable(),
  lastFileType: z
    .enum(['dividend-report', 'activity-statement', 'unknown'])
    .nullable(),
  manualFx: z
    .array(
      z.object({
        currency: z.string(),
        date: z.string(),
        unitsPerEur: z.number(),
        enteredAt: z.string(),
      }),
    )
    .optional(),
  titularidad: z.unknown().optional(),
})

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('El archivo no es un JSON válido.')
  }
}

/** Valida un export en claro ya parseado. Lanza con un mensaje para el usuario. */
function parsePlainExport(raw: unknown): SessionExportPayload {
  const shape = sessionExportShape.safeParse(raw)
  if (!shape.success) {
    throw new Error(
      'Formato de sesión no reconocido. Se esperaba un export JSON generado por taxES (campos app/v/dividendDoc/activityDoc).',
    )
  }
  const docs: Pick<SessionExportPayload, 'dividendDoc' | 'activityDoc'> = {
    dividendDoc: null,
    activityDoc: null,
  }
  for (const key of ['dividendDoc', 'activityDoc'] as const) {
    const value = shape.data[key]
    if (value === null || value === undefined) continue
    const validation = validateStatementDocument(value)
    if (!validation.ok) {
      throw new Error(
        `El archivo no es una sesión válida de taxES: «${key}» no tiene el formato esperado (${validation.issue}).`,
      )
    }
    docs[key] = validation.doc
  }
  if (!docs.dividendDoc && !docs.activityDoc) {
    throw new Error('El archivo no contiene ningún extracto: no hay nada que importar.')
  }
  return {
    app: 'taxES',
    v: 1,
    exportedAt: shape.data.exportedAt,
    ...docs,
    fileName: shape.data.fileName,
    lastFileType: shape.data.lastFileType,
    // Las entradas inválidas se descartan sin rechazar la sesión entera.
    manualFx: (shape.data.manualFx ?? []).filter(isValidManualFxRate),
    // Un valor inválido se ignora (un solo titular) sin rechazar la sesión.
    ...(isValidTitularidad(shape.data.titularidad) && {
      titularidad: shape.data.titularidad,
    }),
  }
}

/**
 * Ejecuta un cálculo derivado capturando cualquier excepción. Los `computed`
 * del store se evalúan durante el render: si el motor lanzara con los datos de
 * la sesión activa, la app quedaría en blanco en cada arranque (la sesión se
 * recarga sola desde IndexedDB) sin forma de salir desde la UI.
 */
function attempt<T>(label: string, fn: () => T): { value: T | null; error: string | null } {
  try {
    return { value: fn(), error: null }
  } catch (err) {
    console.error(`Error al ${label}:`, err)
    return { value: null, error: err instanceof Error ? err.message : String(err) }
  }
}

export type SessionStatus =
  | 'loading'
  | 'idle'
  | 'processing'
  | 'ready'
  | 'error'

export const useSessionStore = defineStore('session', () => {
  const status = ref<SessionStatus>('loading')
  // `shallowRef`, no `ref`: los documentos se sustituyen enteros y nunca se
  // mutan in-place, así que la reactividad profunda solo costaría (miles de
  // eventos envueltos en proxies) y, sobre todo, IMPIDE guardarlos: IndexedDB
  // clona con el algoritmo estructurado, que rechaza los Proxy de Vue
  // (`DataCloneError`). Con `ref` la sesión parecía guardada (actualización
  // optimista) pero no sobrevivía a una recarga.
  const dividendDoc = shallowRef<StatementDocument | null>(null)
  const activityDoc = shallowRef<StatementDocument | null>(null)
  const fileName = ref<string | null>(null)
  const lastFileType = ref<IbkrFileType | null>(null)
  const errorMessage = ref<string | null>(null)

  // Mismo motivo: sus documentos acaban en `dividendDoc`/`activityDoc` al
  // cambiar de sesión, y de ahí vuelven a IndexedDB. La lista se reasigna
  // entera en cada cambio; no usar `.push()` ni mutar sus elementos.
  const savedSessions = shallowRef<StoredSession[]>([])
  const activeSessionId = ref<string | null>(null)

  // Tipos de cambio a mano: lista única para toda la app. Se reasigna entera
  // en cada cambio (mismo motivo que `savedSessions`).
  const manualFxRates = shallowRef<ManualFxRate[]>([])
  // Titulares de la sesión actual. `shallowRef` por lo mismo que los
  // documentos: se guarda tal cual en IndexedDB.
  const titularidad = shallowRef<Titularidad>(TITULARIDAD_UNICA)

  const mergeResult = computed(() =>
    attempt('fusionar los extractos', () =>
      mergeIbkrStatements(dividendDoc.value, activityDoc.value),
    ),
  )
  const mergedDoc = computed<MergedStatementDocument | null>(
    () => mergeResult.value.value,
  )

  const hasAnyData = computed(
    () => dividendDoc.value !== null || activityDoc.value !== null,
  )

  const currentTaxYear = computed<number | null>(
    () => dividendDoc.value?.taxYear ?? activityDoc.value?.taxYear ?? null,
  )

  const currentAccountId = computed<string | null>(
    () =>
      dividendDoc.value?.accountInfo.accountId ??
      activityDoc.value?.accountInfo.accountId ??
      null,
  )

  /**
   * Documentos de OTROS ejercicios de la misma cuenta IBKR, ya en memoria en
   * `savedSessions` (sin round-trip adicional a IndexedDB). No generan eventos
   * tributables en el ejercicio declarable:
   * - `prior` (años anteriores) aporta la base de coste al motor FIFO;
   * - `later` (años posteriores) solo permite detectar recompras tras una
   *   venta con pérdida de final de año (regla anti-elusión).
   */
  const otherYearDocs = computed<{
    prior: StatementDocument[]
    later: StatementDocument[]
  }>(() => {
    const prior: StatementDocument[] = []
    const later: StatementDocument[] = []
    const currentYear = currentTaxYear.value
    const currentAcc = currentAccountId.value
    if (currentYear === null || currentAcc === null) return { prior, later }
    for (const s of savedSessions.value) {
      if (s.accountId !== currentAcc || s.taxYear === currentYear) continue
      // Una sesión guardada ilegible no debe impedir calcular la actual.
      const merged = attempt(`fusionar la sesión ${s.label}`, () =>
        mergeIbkrStatements(s.dividendDoc, s.activityDoc),
      ).value
      if (!merged) continue
      if (s.taxYear < currentYear) prior.push(merged)
      else later.push(merged)
    }
    return { prior, later }
  })

  const summaryResult = computed(() =>
    attempt<IrpfSummary | null>('calcular el resumen IRPF', () => {
      const d = mergedDoc.value
      if (!d) return null
      // Solo producir un resumen IRPF si hay algo que declarar: dividendos,
      // intereses, ventas o gastos de custodia. Las compras sueltas no generan
      // casilla alguna — caeríamos en un resumen todo-ceros que confunde al
      // usuario. En ese caso devolvemos null y Home.vue muestra el estado
      // parcial (upload + slots con check).
      const hasDeclarable = d.events.some(
        (e) =>
          e.kind === 'dividend' ||
          e.kind === 'interest' ||
          (e.kind === 'trade' && e.side === 'sell') ||
          (e.kind === 'fee' && (e.feeType === 'custody' || e.feeType === 'adr-fee')),
      )
      if (!hasDeclarable) return null
      const rates = manualFxRates.value
      return applyRules(applyManualFx(d, rates), {
        priorDocs: otherYearDocs.value.prior.map((p) => applyManualFx(p, rates)),
        laterDocs: otherYearDocs.value.later,
        titularidad: titularidad.value,
      })
    }),
  )
  const summary = computed<IrpfSummary | null>(() => summaryResult.value.value)

  /**
   * Importes sin tipo del BCE que cambian el resumen del ejercicio, agrupados
   * por (divisa, fecha), con el tipo manual ya introducido si lo hay.
   */
  const fxToEnter = computed<FxToEnter[]>(() => {
    const year = currentTaxYear.value
    if (year === null) return []
    return (
      attempt('buscar importes sin tipo de cambio', () =>
        collectFxToEnter(
          mergedDoc.value,
          otherYearDocs.value.prior,
          year,
          manualFxRates.value,
        ),
      ).value ?? []
    )
  })

  /**
   * Mensaje si la fusión o el motor de reglas lanzaron con los datos de la
   * sesión activa; `null` en el caso normal. La UI lo muestra en un panel con
   * salida (eliminar la sesión / volver a subir los CSV).
   */
  const computeError = computed<string | null>(
    () => mergeResult.value.error ?? summaryResult.value.error,
  )

  // -----------------------------------------------------------------------
  // Inicialización: migración de localStorage → IDB y carga de sesión activa
  // -----------------------------------------------------------------------

  async function init(): Promise<void> {
    status.value = 'loading'
    try {
      await migrateFromLocalStorage()
      await refreshSessions()
      try {
        manualFxRates.value = await loadManualFxRates()
      } catch (err) {
        console.error('No se pudieron leer los tipos de cambio manuales:', err)
      }
      const activeId = await getActiveSessionId()
      if (activeId) {
        const s = await dbLoadSession(activeId)
        if (s) applyStoredSession(s)
      }
      status.value = hasAnyData.value ? 'ready' : 'idle'
    } catch (err) {
      console.error('Error al inicializar la sesión:', err)
      status.value = 'idle'
    }
  }

  async function refreshSessions(): Promise<void> {
    try {
      savedSessions.value = await dbListSessions()
    } catch {
      savedSessions.value = []
    }
  }

  function applyStoredSession(s: StoredSession): void {
    dividendDoc.value = s.dividendDoc
    activityDoc.value = s.activityDoc
    fileName.value = s.fileName
    lastFileType.value = s.lastFileType
    titularidad.value = isValidTitularidad(s.titularidad) ? s.titularidad : TITULARIDAD_UNICA
    activeSessionId.value = s.id
  }

  // -----------------------------------------------------------------------
  // Auto-save
  // -----------------------------------------------------------------------

  async function persistCurrent(): Promise<void> {
    if (!hasAnyData.value) return
    const year = currentTaxYear.value
    const accountId = currentAccountId.value
    if (year === null || accountId === null) return

    const id = makeSessionId(year, accountId)
    const now = new Date().toISOString()
    const existing = savedSessions.value.find((s) => s.id === id)

    const session: StoredSession = {
      id,
      label: makeSessionLabel(year, accountId),
      taxYear: year,
      accountId,
      // `toRaw` es un seguro: si algún día un documento llegara aquí envuelto
      // en un proxy reactivo, IndexedDB no podría clonarlo.
      dividendDoc: toRaw(dividendDoc.value),
      activityDoc: toRaw(activityDoc.value),
      fileName: fileName.value,
      lastFileType: lastFileType.value,
      titularidad: { ...titularidad.value },
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }

    // Actualización optimista: refresca el estado en memoria antes de la
    // escritura asíncrona a IndexedDB. Así el dropdown muestra la sesión y
    // el punto verde de inmediato, sin esperar al round-trip con IDB.
    const next = [...savedSessions.value]
    const idx = next.findIndex((s) => s.id === id)
    if (idx >= 0) next[idx] = session
    else next.push(session)
    savedSessions.value = next.sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    )
    activeSessionId.value = id

    // Persistencia en IDB en segundo plano.
    try {
      await dbSaveSession(session)
      await setActiveSessionId(id)
    } catch (err) {
      console.error('No se pudo guardar la sesión en IndexedDB:', err)
    }
  }

  // No usamos `{ deep: true }`: los documentos se re-asignan enteros tras
  // cada parseo y al cambiar de sesión; nunca se mutan in-place. El watch por
  // identidad basta y evita rastrear miles de eventos como dependencias
  // reactivas.
  watch([dividendDoc, activityDoc], () => {
    void persistCurrent()
  })

  // -----------------------------------------------------------------------
  // Carga de archivo
  // -----------------------------------------------------------------------

  async function loadFile(file: File): Promise<void> {
    status.value = 'processing'
    fileName.value = file.name
    errorMessage.value = null

    try {
      if (file.size > MAX_FILE_BYTES) {
        throw new Error(
          `El archivo supera el tamaño máximo (${(MAX_FILE_BYTES / 1024 / 1024).toFixed(0)} MB).`,
        )
      }
      await new Promise((r) => setTimeout(r, 0))
      const text = await file.text()
      const type = detectIbkrFileType(text)
      lastFileType.value = type

      if (type === 'unknown') {
        throw new Error(
          'No se reconoce el archivo como un informe de Interactive Brokers. Se esperaba un "DividendReport.csv" (empieza por "Account,…") o un "Informe de Actividad.csv" (empieza por "Statement,…").',
        )
      }

      if (type === 'dividend-report') {
        dividendDoc.value = parseIbkrDividendReport(text)
      } else {
        // Carga bajo demanda: este módulo incluye el histórico de tipos BCE.
        const { parseIbkrActivityStatement } = await import(
          '@lib/parser/ibkr/activity-statement'
        ).catch(() => {
          throw new Error(
            'No se pudo cargar el módulo de tipos de cambio BCE. Comprueba la conexión y recarga la página.',
          )
        })
        activityDoc.value = parseIbkrActivityStatement(text)
      }

      // Nos quedamos en la vista de upload tras un parseo correcto para que el
      // usuario vea el slot marcado con ✓ y pueda añadir más archivos antes de
      // pasar al resumen. La navegación al resumen la controla `showSummary()`
      // (botón «Ver resumen IRPF» de UploadZone).
      status.value = 'idle'
    } catch (err) {
      errorMessage.value = err instanceof Error ? err.message : String(err)
      status.value = 'error'
    }
  }

  // -----------------------------------------------------------------------
  // Operaciones sobre sesiones guardadas
  // -----------------------------------------------------------------------

  async function switchSession(id: string): Promise<void> {
    const s = await dbLoadSession(id)
    if (!s) return
    applyStoredSession(s)
    await setActiveSessionId(id)
    status.value = hasAnyData.value ? 'ready' : 'idle'
  }

  /** Limpia la sesión en memoria (sin borrar de IDB). */
  async function newSession(): Promise<void> {
    dividendDoc.value = null
    activityDoc.value = null
    fileName.value = null
    lastFileType.value = null
    titularidad.value = TITULARIDAD_UNICA
    errorMessage.value = null
    activeSessionId.value = null
    await setActiveSessionId(null)
    status.value = 'idle'
  }

  async function deleteSession(id: string): Promise<void> {
    await dbDeleteSession(id)
    if (activeSessionId.value === id) {
      await newSession()
    }
    await refreshSessions()
  }

  function reset(): void {
    void newSession()
  }

  function backToUpload(): void {
    status.value = 'idle'
    errorMessage.value = null
  }

  /** Vuelve a la vista de resumen si hay datos cargados y tiene contenido útil. */
  function showSummary(): void {
    if (!hasAnyData.value) return
    status.value = 'ready'
    errorMessage.value = null
  }

  // -----------------------------------------------------------------------
  // Tipos de cambio introducidos a mano
  // -----------------------------------------------------------------------

  function persistManualFx(next: ManualFxRate[]): void {
    // Optimista: el resumen se recalcula ya; IndexedDB va detrás.
    manualFxRates.value = next
    saveManualFxRates(next).catch((err: unknown) => {
      console.error('No se pudieron guardar los tipos de cambio manuales:', err)
    })
  }

  /**
   * Guarda (o corrige) el tipo de una divisa en una fecha, con el convenio del
   * BCE: unidades de la divisa por 1 euro. Devuelve `false` si no es válido.
   */
  function setManualFxRate(currency: string, date: string, unitsPerEur: number): boolean {
    const rate: ManualFxRate = {
      currency,
      date,
      unitsPerEur,
      enteredAt: new Date().toISOString(),
    }
    if (!isValidManualFxRate(rate) || !isValidUnitsPerEur(unitsPerEur)) return false
    const key = manualFxKey(currency, date)
    persistManualFx([
      ...manualFxRates.value.filter((r) => manualFxKey(r.currency, r.date) !== key),
      rate,
    ])
    return true
  }

  /**
   * Mismo tipo para varias fechas de una divisa (p. ej. todas las que faltan).
   * Cada fecha se guarda por separado, como si se hubiera tecleado una a una.
   */
  function setManualFxRateForDates(
    currency: string,
    dates: readonly string[],
    unitsPerEur: number,
  ): boolean {
    const enteredAt = new Date().toISOString()
    const added = dates.map((date) => ({ currency, date, unitsPerEur, enteredAt }))
    if (added.length === 0 || !added.every(isValidManualFxRate)) return false
    const keys = new Set(added.map((r) => manualFxKey(r.currency, r.date)))
    persistManualFx([
      ...manualFxRates.value.filter((r) => !keys.has(manualFxKey(r.currency, r.date))),
      ...added,
    ])
    return true
  }

  function removeManualFxRate(currency: string, date: string): void {
    const key = manualFxKey(currency, date)
    persistManualFx(manualFxRates.value.filter((r) => manualFxKey(r.currency, r.date) !== key))
  }

  // -----------------------------------------------------------------------
  // Titulares de la cuenta
  // -----------------------------------------------------------------------

  /**
   * Cambia los titulares de la sesión actual y la forma de declarar. El
   * resumen se recalcula al momento; la sesión se guarda detrás. Devuelve
   * `false` si el valor no es válido.
   */
  function setTitularidad(next: Titularidad): boolean {
    if (!isValidTitularidad(next)) return false
    titularidad.value =
      next.modo === 'separada' ? { ...next } : { modo: next.modo, porcentaje: 100 }
    void persistCurrent()
    return true
  }

  // -----------------------------------------------------------------------
  // Import / Export JSON de sesión completa
  // -----------------------------------------------------------------------

  function exportSummaryCsv(): string | null {
    if (!summary.value) return null
    return buildSummaryByCountryCsv(summary.value)
  }

  function exportDividendsCsv(): string | null {
    const d = mergedDoc.value
    if (!d) return null
    // Con la parte del titular, como el resto del resumen.
    return buildDividendsDetailCsv(applyOwnershipShare(d, ownershipShare(titularidad.value)))
  }

  function exportPlusvaliasCsv(): string | null {
    const p = summary.value?.plusvalias
    if (!p) return null
    return buildPlusvaliasCsv(p)
  }

  function exportGastosCsv(): string | null {
    const g = summary.value?.gastos
    if (!g) return null
    return buildGastosCsv(g)
  }

  function exportInteresesCsv(): string | null {
    const i = summary.value?.intereses
    if (!i) return null
    return buildInteresesCsv(i)
  }

  function exportSessionJson(): string {
    const payload: SessionExportPayload = {
      app: 'taxES',
      v: 1,
      exportedAt: new Date().toISOString(),
      dividendDoc: dividendDoc.value,
      activityDoc: activityDoc.value,
      fileName: fileName.value,
      lastFileType: lastFileType.value,
    }
    // Solo los tipos que usan los extractos de esta sesión.
    const used = missingFxKeys([dividendDoc.value, activityDoc.value])
    const manualFx = manualFxRates.value.filter((r) =>
      used.has(manualFxKey(r.currency, r.date)),
    )
    if (manualFx.length > 0) payload.manualFx = manualFx
    if (titularidad.value.modo !== 'unico') payload.titularidad = { ...titularidad.value }
    return JSON.stringify(payload, null, 2)
  }

  /**
   * Detecta si un texto JSON es un export en claro (`plain`), un backup cifrado
   * (`encrypted`) o no parece de taxES (`invalid`). Solo mira la forma exterior
   * para decidir el flujo; la validación completa la hacen `readSessionImport`
   * y `decryptSessionImport`, que dan un mensaje concreto si algo falla.
   */
  function detectImportKind(text: string): 'plain' | 'encrypted' | 'invalid' {
    try {
      const raw: unknown = JSON.parse(text)
      if (isEncryptedEnvelope(raw)) return 'encrypted'
      if (sessionExportShape.safeParse(raw).success) return 'plain'
      return 'invalid'
    } catch {
      return 'invalid'
    }
  }

  function toCandidate(payload: SessionExportPayload): SessionImportCandidate {
    const doc = payload.dividendDoc ?? payload.activityDoc
    const accountId =
      payload.dividendDoc?.accountInfo.accountId ??
      payload.activityDoc?.accountInfo.accountId ??
      null
    if (!doc || accountId === null) {
      return { payload, label: null, replaces: null }
    }
    const id = makeSessionId(doc.taxYear, accountId)
    return {
      payload,
      label: makeSessionLabel(doc.taxYear, accountId),
      replaces: savedSessions.value.find((s) => s.id === id) ?? null,
    }
  }

  /**
   * Lee y valida un export en claro SIN aplicarlo. Lanza un `Error` con mensaje
   * para el usuario si el archivo no es una sesión válida.
   */
  function readSessionImport(text: string): SessionImportCandidate {
    return toCandidate(parsePlainExport(parseJson(text)))
  }

  /**
   * Descifra un backup y valida su contenido SIN aplicarlo. Propaga los errores
   * de `decryptEnvelope` (`WrongPassphraseError`, `WeakEnvelopeError`,
   * `InvalidEnvelopeError`) y los de validación de la sesión.
   */
  async function decryptSessionImport(
    text: string,
    passphrase: string,
  ): Promise<SessionImportCandidate> {
    const raw = parseJson(text)
    if (!isEncryptedEnvelope(raw)) {
      throw new Error('El archivo no es un backup cifrado de taxES.')
    }
    return readSessionImport(await decryptEnvelope(raw, passphrase))
  }

  /**
   * Aplica una sesión ya validada. El auto-guardado la persiste con la clave
   * `(ejercicio, cuenta)`: si `candidate.replaces` no es null, la sustituye —
   * la UI debe haber pedido confirmación antes de llamar aquí.
   */
  function commitSessionImport(candidate: SessionImportCandidate): void {
    const { payload } = candidate
    // Antes que los documentos: su cambio dispara el auto-guardado.
    titularidad.value = payload.titularidad ?? TITULARIDAD_UNICA
    dividendDoc.value = payload.dividendDoc
    activityDoc.value = payload.activityDoc
    fileName.value = payload.fileName
    lastFileType.value = payload.lastFileType
    errorMessage.value = null
    status.value = 'ready'
    // Los tipos manuales del archivo solo rellenan huecos: si ya hay uno para
    // la misma divisa y fecha, se queda el actual.
    const incoming = payload.manualFx ?? []
    if (incoming.length > 0) {
      const merged = mergeManualFxRates(manualFxRates.value, incoming)
      if (merged.length !== manualFxRates.value.length) persistManualFx(merged)
    }
  }

  /** Cifra la sesión actual con una passphrase y devuelve el envelope JSON. */
  async function exportSessionEncrypted(passphrase: string): Promise<string> {
    const plaintext = exportSessionJson()
    const envelope = await encryptJsonToEnvelope(plaintext, passphrase)
    return JSON.stringify(envelope, null, 2)
  }

  return {
    status,
    dividendDoc,
    activityDoc,
    mergedDoc,
    summary,
    computeError,
    fileName,
    lastFileType,
    errorMessage,
    hasAnyData,
    savedSessions,
    activeSessionId,
    currentTaxYear,
    currentAccountId,
    manualFxRates,
    fxToEnter,
    titularidad,
    setTitularidad,
    setManualFxRate,
    setManualFxRateForDates,
    removeManualFxRate,
    init,
    loadFile,
    reset,
    backToUpload,
    showSummary,
    switchSession,
    newSession,
    deleteSession,
    refreshSessions,
    exportSessionJson,
    exportSessionEncrypted,
    exportSummaryCsv,
    exportDividendsCsv,
    exportPlusvaliasCsv,
    exportGastosCsv,
    exportInteresesCsv,
    detectImportKind,
    readSessionImport,
    decryptSessionImport,
    commitSessionImport,
  }
})
