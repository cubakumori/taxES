import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ACTIVITY_STATEMENT_WITH_BUYS_2024,
  ACTIVITY_STATEMENT_WITH_FEES_2025,
  ACTIVITY_STATEMENT_WITH_INTEREST_2025,
  ACTIVITY_STATEMENT_WITH_SELLS_2025,
  DIVIDEND_REPORT_BASIC_2025,
} from '@lib/__fixtures__'
import { WrongPassphraseError } from '@lib/crypto/envelope'
import type { StoredSession } from '@lib/storage/sessions'
import { useSessionStore } from './session'

/**
 * IndexedDB simulado en memoria. Lo importante es `structuredClone`: es el
 * mismo algoritmo con el que IndexedDB copia lo que se le entrega, y rechaza
 * los Proxy reactivos de Vue con `DataCloneError`. Un doble que guardara la
 * referencia sin clonar no habría detectado que las sesiones no se guardaban.
 */
const fakeDb = vi.hoisted(() => ({
  sessions: new Map<string, unknown>(),
  active: null as string | null,
  manualFx: [] as unknown[],
}))

vi.mock('@lib/storage/manual-fx', () => ({
  loadManualFxRates: async () => structuredClone(fakeDb.manualFx),
  saveManualFxRates: async (rates: unknown[]) => {
    fakeDb.manualFx = structuredClone(rates)
  },
}))

vi.mock('@lib/storage/sessions', async (importOriginal) => {
  const original = await importOriginal<typeof import('@lib/storage/sessions')>()
  return {
    ...original,
    saveSession: async (s: StoredSession) => {
      fakeDb.sessions.set(s.id, structuredClone(s))
    },
    loadSession: async (id: string) => {
      const s = fakeDb.sessions.get(id)
      return s ? structuredClone(s) : null
    },
    listSessions: async () =>
      [...fakeDb.sessions.values()].map((s) => structuredClone(s)),
    deleteSession: async (id: string) => {
      fakeDb.sessions.delete(id)
    },
    getActiveSessionId: async () => fakeDb.active,
    setActiveSessionId: async (id: string | null) => {
      fakeDb.active = id
    },
    migrateFromLocalStorage: async () => 0,
  }
})

const SESSION_2024 = '2024-U…234'
const SESSION_2025 = '2025-U…234'
const TEST_PASSPHRASE = 'clave-de-prueba-01'

const csvFile = (text: string, name = 'extracto.csv'): File =>
  new File([text], name, { type: 'text/csv' })

/** Espera a que el auto-guardado (watch asíncrono) haya escrito la sesión. */
const waitForSaved = (id: string): Promise<void> =>
  vi.waitFor(() => {
    expect(fakeDb.sessions.has(id)).toBe(true)
    expect(fakeDb.active).toBe(id)
  })

function freshStore() {
  setActivePinia(createPinia())
  return useSessionStore()
}

beforeEach(() => {
  fakeDb.sessions.clear()
  fakeDb.active = null
  fakeDb.manualFx = []
  vi.restoreAllMocks()
})

describe('session store — persistencia', () => {
  it('guarda la sesión tras cargar un extracto y la recupera al reiniciar', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = freshStore()
    await store.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_SELLS_2025))
    expect(store.errorMessage).toBeNull()
    await waitForSaved(SESSION_2025)
    // Si el documento llegara a IndexedDB envuelto en un Proxy reactivo, el
    // guardado fallaría con DataCloneError y solo se vería en la consola.
    expect(errors).not.toHaveBeenCalled()

    const reloaded = freshStore()
    await reloaded.init()
    expect(reloaded.status).toBe('ready')
    expect(reloaded.activeSessionId).toBe(SESSION_2025)
    expect(reloaded.activityDoc?.events.length).toBe(store.activityDoc?.events.length)
    expect(reloaded.savedSessions.map((s) => s.id)).toEqual([SESSION_2025])
  })

  it('una sesión restaurada se puede volver a guardar (añadir el segundo archivo)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const first = freshStore()
    await first.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_SELLS_2025))
    await waitForSaved(SESSION_2025)

    const store = freshStore()
    await store.init()
    await store.loadFile(csvFile(DIVIDEND_REPORT_BASIC_2025))
    await vi.waitFor(() => {
      const saved = fakeDb.sessions.get(SESSION_2025) as StoredSession
      expect(saved.dividendDoc).not.toBeNull()
      expect(saved.activityDoc).not.toBeNull()
    })
    expect(errors).not.toHaveBeenCalled()
  })

  it('usa los extractos de años anteriores de la misma cuenta como base FIFO', async () => {
    const store = freshStore()
    await store.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_BUYS_2024))
    await waitForSaved(SESSION_2024)
    await store.newSession()
    await store.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_SELLS_2025))
    await waitForSaved(SESSION_2025)

    const eng = store.summary?.plusvalias?.rows.find((r) => r.symbol === 'ENG')
    expect(eng?.acquisitionFrom).toBe('2024-03-10')
    expect(eng?.hasIncompleteBasis).toBe(false)

    // Cambiar a la sesión antigua y volver no rompe el guardado.
    await store.switchSession(SESSION_2024)
    expect(store.currentTaxYear).toBe(2024)
    await store.switchSession(SESSION_2025)
    expect(store.summary?.plusvalias?.rows.length).toBeGreaterThan(0)
  })

  it('un Informe de Actividad en inglés se rechaza con un mensaje que dice cómo descargarlo', async () => {
    const store = freshStore()
    const english = `Statement,Header,Field Name,Field Value
Account Information,Header,Field Name,Field Value
Account Information,Data,Account,U00001234
Trades,Header,DataDiscriminator,Currency,Symbol
`
    await store.loadFile(csvFile(english))
    expect(store.status).toBe('error')
    expect(store.errorMessage).toMatch(/inglés/)
    expect(store.activityDoc).toBeNull()
  })

  it('genera resumen con solo intereses o solo gastos de custodia, y no con compras sueltas', async () => {
    const store = freshStore()
    await store.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_BUYS_2024))
    await waitForSaved(SESSION_2024)
    expect(store.summary).toBeNull()

    await store.newSession()
    await store.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_INTEREST_2025))
    expect(store.summary?.intereses?.casilla).toBe('0027')
    expect(store.summary?.intereses?.ingresosIntegros).toBeGreaterThan(0)

    await store.newSession()
    await store.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_FEES_2025))
    expect(store.summary?.gastos?.custodia.totalEur).toBeGreaterThan(0)
    expect(store.summary?.casillaDividendos.ingresosIntegros).toBe(0)
  })
})

describe('session store — importación', () => {
  async function storeWithSession() {
    const store = freshStore()
    await store.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_SELLS_2025))
    await waitForSaved(SESSION_2025)
    store.showSummary()
    return store
  }

  it('avisa de que importar sustituiría una sesión guardada, sin aplicarla todavía', async () => {
    const store = await storeWithSession()
    const json = store.exportSessionJson()
    const before = store.activityDoc

    const candidate = store.readSessionImport(json)
    expect(candidate.label).toBe('Renta 2025 · U…234')
    expect(candidate.replaces?.id).toBe(SESSION_2025)
    expect(store.activityDoc).toBe(before)

    store.commitSessionImport(candidate)
    expect(store.activityDoc).not.toBe(before)
    expect(store.status).toBe('ready')
  })

  it('una sesión nueva (otro ejercicio) no pide sustituir nada', async () => {
    const other = freshStore()
    await other.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_BUYS_2024))
    const json2024 = other.exportSessionJson()

    fakeDb.sessions.clear()
    fakeDb.active = null
    const store = await storeWithSession()
    expect(store.readSessionImport(json2024).replaces).toBeNull()
  })

  it.each([
    ['texto que no es JSON', 'esto no es json', /JSON válido/],
    ['JSON ajeno a taxES', JSON.stringify({ hola: 1 }), /no reconocido/],
  ])('rechaza %s sin tocar la sesión abierta', async (_label, text, messageRe) => {
    const store = await storeWithSession()
    expect(() => store.readSessionImport(text)).toThrow(messageRe)
    expect(store.status).toBe('ready')
    expect(store.errorMessage).toBeNull()
  })

  it('rechaza un export con un evento malformado e indica dónde está', async () => {
    const store = await storeWithSession()
    const data = JSON.parse(store.exportSessionJson())
    data.activityDoc.events[2].gross.eur = 'mil'
    expect(() => store.readSessionImport(JSON.stringify(data))).toThrow(
      /activityDoc.*events\[2\]\.gross\.eur/,
    )
    expect(store.status).toBe('ready')
  })

  it('rechaza un export sin ningún extracto', async () => {
    const store = await storeWithSession()
    const data = JSON.parse(store.exportSessionJson())
    data.activityDoc = null
    data.dividendDoc = null
    expect(() => store.readSessionImport(JSON.stringify(data))).toThrow(
      /no contiene ningún extracto/,
    )
  })

  it('backup cifrado: ida y vuelta, y passphrase incorrecta sin efectos', async () => {
    const store = await storeWithSession()
    const encrypted = await store.exportSessionEncrypted(TEST_PASSPHRASE)
    expect(store.detectImportKind(encrypted)).toBe('encrypted')

    await expect(
      store.decryptSessionImport(encrypted, 'otra-passphrase'),
    ).rejects.toBeInstanceOf(WrongPassphraseError)
    expect(store.status).toBe('ready')
    expect(store.errorMessage).toBeNull()

    const candidate = await store.decryptSessionImport(encrypted, TEST_PASSPHRASE)
    expect(candidate.replaces?.id).toBe(SESSION_2025)
    expect(candidate.payload.activityDoc?.events.length).toBe(
      store.activityDoc?.events.length,
    )
  })
})

describe('session store — red de seguridad del cálculo', () => {
  it('si el motor lanza con los datos de la sesión, expone computeError en vez de romper', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = freshStore()
    await store.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_SELLS_2025))
    expect(store.computeError).toBeNull()

    // Datos corruptos que se saltan la validación (p. ej. una sesión guardada
    // por una versión anterior): una operación sin instrumento.
    const candidate = store.readSessionImport(store.exportSessionJson())
    const trade = candidate.payload.activityDoc!.events.find((e) => e.kind === 'trade')!
    ;(trade as unknown as { instrument: unknown }).instrument = null
    store.commitSessionImport(candidate)

    expect(store.summary).toBeNull()
    expect(store.computeError).toEqual(expect.any(String))
    expect(errors).toHaveBeenCalled()
  })
})

describe('session store — tipos de cambio a mano', () => {
  async function storeWithInterest() {
    const store = freshStore()
    await store.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_INTEREST_2025))
    await waitForSaved(SESSION_2025)
    store.showSummary()
    return store
  }

  it('lista lo pendiente, aplica el tipo al resumen y lo guarda', async () => {
    const store = await storeWithInterest()
    expect(store.fxToEnter.map((i) => [i.currency, i.date, i.rate])).toEqual([
      ['CNH', '2025-04-03', undefined],
    ])
    const before = store.summary!.intereses!.ingresosIntegros

    expect(store.setManualFxRate('CNH', '2025-04-03', 8)).toBe(true)
    expect(store.summary!.intereses!.ingresosIntegros).toBeCloseTo(before + 10 / 8, 6)
    expect(store.fxToEnter[0]?.rate?.unitsPerEur).toBe(8)
    await vi.waitFor(() => expect(fakeDb.manualFx).toHaveLength(1))

    // Sobrevive a una recarga.
    const reloaded = freshStore()
    await reloaded.init()
    expect(reloaded.manualFxRates).toHaveLength(1)
    expect(reloaded.summary!.intereses!.rowsExcludedMissingFx).toBe(0)

    // Corregir sustituye; quitar vuelve a dejarlo pendiente.
    reloaded.setManualFxRate('CNH', '2025-04-03', 10)
    expect(reloaded.manualFxRates).toHaveLength(1)
    reloaded.removeManualFxRate('CNH', '2025-04-03')
    expect(reloaded.summary!.intereses!.rowsExcludedMissingFx).toBe(1)
  })

  it('rechaza un tipo no válido sin tocar nada', async () => {
    const store = await storeWithInterest()
    expect(store.setManualFxRate('CNH', '2025-04-03', 0)).toBe(false)
    expect(store.setManualFxRate('CNH', '2025-04-03', Number.NaN)).toBe(false)
    expect(store.setManualFxRate('EUR', '2025-04-03', 1)).toBe(false)
    expect(store.manualFxRates).toHaveLength(0)
  })

  it('el export lleva los tipos que usa la sesión y el import solo rellena huecos', async () => {
    const store = await storeWithInterest()
    store.setManualFxRate('CNH', '2025-04-03', 8)
    store.setManualFxRate('TWD', '2025-01-10', 35) // no lo usa esta sesión
    const data = JSON.parse(store.exportSessionJson())
    expect(data.manualFx).toEqual([expect.objectContaining({ currency: 'CNH', unitsPerEur: 8 })])

    // Otro navegador sin tipos: el import los trae.
    fakeDb.sessions.clear()
    fakeDb.active = null
    fakeDb.manualFx = []
    const other = freshStore()
    await other.init()
    other.commitSessionImport(other.readSessionImport(JSON.stringify(data)))
    expect(other.manualFxRates.map((r) => r.unitsPerEur)).toEqual([8])

    // Con un tipo propio distinto para esa fecha, se conserva el propio.
    const mine = freshStore()
    await mine.init()
    mine.setManualFxRate('CNH', '2025-04-03', 9)
    mine.commitSessionImport(mine.readSessionImport(JSON.stringify(data)))
    expect(mine.manualFxRates.map((r) => r.unitsPerEur)).toEqual([9])
  })

  it('acepta exports sin tipos manuales (versiones anteriores)', async () => {
    const store = await storeWithInterest()
    const data = JSON.parse(store.exportSessionJson())
    expect(data.manualFx).toBeUndefined()
    expect(() => store.readSessionImport(JSON.stringify(data))).not.toThrow()
  })
})

describe('session store — mismo tipo para varias fechas', () => {
  it('guarda cada fecha por separado y rechaza un tipo no válido', async () => {
    const store = freshStore()
    await store.loadFile(csvFile(ACTIVITY_STATEMENT_WITH_FEES_2025))
    const twd = store.fxToEnter.filter((i) => i.currency === 'TWD').map((i) => i.date)
    expect(twd.length).toBeGreaterThan(1)

    expect(store.setManualFxRateForDates('TWD', twd, 0)).toBe(false)
    expect(store.setManualFxRateForDates('TWD', [], 35)).toBe(false)
    expect(store.manualFxRates).toHaveLength(0)

    expect(store.setManualFxRateForDates('TWD', twd, 35)).toBe(true)
    expect(store.manualFxRates.map((r) => r.date).sort()).toEqual([...twd].sort())
    expect(store.fxToEnter.every((i) => i.rate?.unitsPerEur === 35)).toBe(true)
    expect(store.summary?.gastos?.custodia.rowsExcludedMissingFx).toBe(0)
  })
})

describe('session store — titulares de la cuenta', () => {
  async function storeWithDividends() {
    const store = freshStore()
    await store.loadFile(csvFile(DIVIDEND_REPORT_BASIC_2025))
    await waitForSaved(SESSION_2025)
    return store
  }

  it('por separado reparte el resumen, se guarda con la sesión y vuelve al recargar', async () => {
    const store = await storeWithDividends()
    const full = store.summary!.casillaDividendos.ingresosIntegros
    const fullCsv = store.exportDividendsCsv()
    expect(store.titularidad.modo).toBe('unico')

    expect(store.setTitularidad({ modo: 'separada', porcentaje: 50 })).toBe(true)
    expect(store.summary!.casillaDividendos.ingresosIntegros).toBeCloseTo(full / 2, 8)
    expect(store.summary!.titularidad).toEqual({ modo: 'separada', porcentaje: 50 })
    await vi.waitFor(() =>
      expect((fakeDb.sessions.get(SESSION_2025) as StoredSession).titularidad).toEqual({
        modo: 'separada',
        porcentaje: 50,
      }),
    )

    const reloaded = freshStore()
    await reloaded.init()
    expect(reloaded.titularidad).toEqual({ modo: 'separada', porcentaje: 50 })
    expect(reloaded.summary!.casillaDividendos.ingresosIntegros).toBeCloseTo(full / 2, 8)

    // El CSV de dividendos también sale con la parte del titular.
    const csv = reloaded.exportDividendsCsv()!
    expect(csv).toBeTruthy()
    expect(csv).not.toBe(fullCsv)

    await reloaded.newSession()
    expect(reloaded.titularidad.modo).toBe('unico')
  })

  it('conjunta guarda 100 % aunque se pase otro porcentaje, y rechaza valores no válidos', async () => {
    const store = await storeWithDividends()
    expect(store.setTitularidad({ modo: 'conjunta', porcentaje: 30 })).toBe(true)
    expect(store.titularidad).toEqual({ modo: 'conjunta', porcentaje: 100 })
    expect(store.setTitularidad({ modo: 'separada', porcentaje: 0 })).toBe(false)
    expect(store.setTitularidad({ modo: 'separada', porcentaje: 120 })).toBe(false)
    expect(store.titularidad).toEqual({ modo: 'conjunta', porcentaje: 100 })
  })

  it('viaja en el export de sesión y se aplica al importar', async () => {
    const store = await storeWithDividends()
    store.setTitularidad({ modo: 'separada', porcentaje: 25 })
    const json = store.exportSessionJson()
    expect(JSON.parse(json).titularidad).toEqual({ modo: 'separada', porcentaje: 25 })

    fakeDb.sessions.clear()
    fakeDb.active = null
    const other = freshStore()
    await other.init()
    other.commitSessionImport(other.readSessionImport(json))
    expect(other.titularidad).toEqual({ modo: 'separada', porcentaje: 25 })
    await vi.waitFor(() =>
      expect((fakeDb.sessions.get(SESSION_2025) as StoredSession).titularidad).toEqual({
        modo: 'separada',
        porcentaje: 25,
      }),
    )
  })

  it('un solo titular no añade nada al export, y un valor no válido se ignora al importar', async () => {
    const store = await storeWithDividends()
    const data = JSON.parse(store.exportSessionJson())
    expect(data.titularidad).toBeUndefined()

    data.titularidad = { modo: 'separada', porcentaje: 500 }
    const candidate = store.readSessionImport(JSON.stringify(data))
    expect(candidate.payload.titularidad).toBeUndefined()
    store.commitSessionImport(candidate)
    expect(store.titularidad.modo).toBe('unico')
  })
})
