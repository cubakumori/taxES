import { describe, expect, it } from 'vitest'
import { getFuente, RULES_ENGINES } from './engines'
import type { FuenteId } from './normativa'

const OFFICIAL_HOSTS = new Set([
  'www.boe.es',
  'sede.agenciatributaria.gob.es',
  'www.hacienda.gob.es',
])

describe.each(RULES_ENGINES.map((e) => [e.taxYear, e] as const))(
  'ficha de normativa del motor %i',
  (taxYear, engine) => {
    it('corresponde al ejercicio del motor', () => {
      // Si falla, se ha registrado un motor con la ficha de otro ejercicio.
      expect(engine.normativa.taxYear).toBe(taxYear)
      expect(engine.version).toContain(String(taxYear))
    })

    it('tiene una fecha de comprobación válida', () => {
      expect(engine.normativa.verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(Number.isNaN(Date.parse(engine.normativa.verifiedOn))).toBe(false)
    })

    it('solo enlaza a fuentes oficiales por https, sin ids repetidos', () => {
      const { sources } = engine.normativa
      expect(sources.length).toBeGreaterThan(0)
      for (const s of sources) {
        const url = new URL(s.url)
        expect(url.protocol).toBe('https:')
        expect(OFFICIAL_HOSTS.has(url.host)).toBe(true)
      }
      const ids = sources.map((s) => s.id)
      expect(new Set(ids).size).toBe(ids.length)
    })
  },
)

describe('getFuente', () => {
  it('encuentra cada fuente del motor más reciente por su id', () => {
    const latest = RULES_ENGINES[RULES_ENGINES.length - 1]!
    for (const s of latest.normativa.sources) expect(getFuente(s.id).url).toBe(s.url)
  })

  it('usa la ficha del ejercicio pedido', () => {
    expect(getFuente('orden-modelo-100', 2025).label).toContain('2025')
  })

  it('falla con un id que no existe', () => {
    expect(() => getFuente('no-existe' as FuenteId)).toThrow()
  })
})
