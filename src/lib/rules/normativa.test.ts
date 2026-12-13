import { describe, expect, it } from 'vitest'
import { checkRulesFreshness, getFuente, NORMATIVA_VIGENTE, type FuenteId } from './normativa'
import { RULES_TAX_YEAR } from './rules_IRPF_2025'

const OFFICIAL_HOSTS = new Set([
  'www.boe.es',
  'sede.agenciatributaria.gob.es',
  'www.hacienda.gob.es',
])

describe('NORMATIVA_VIGENTE', () => {
  it('corresponde al ejercicio del motor activo', () => {
    // Si este test falla, se ha añadido un motor nuevo sin su ficha de fuentes.
    expect(NORMATIVA_VIGENTE.taxYear).toBe(RULES_TAX_YEAR)
  })

  it('tiene una fecha de comprobación válida', () => {
    expect(NORMATIVA_VIGENTE.verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(Number.isNaN(Date.parse(NORMATIVA_VIGENTE.verifiedOn))).toBe(false)
  })

  it('solo enlaza a fuentes oficiales por https', () => {
    expect(NORMATIVA_VIGENTE.sources.length).toBeGreaterThan(0)
    for (const s of NORMATIVA_VIGENTE.sources) {
      const url = new URL(s.url)
      expect(url.protocol).toBe('https:')
      expect(OFFICIAL_HOSTS.has(url.host)).toBe(true)
    }
  })
})

describe('getFuente', () => {
  it('encuentra cada fuente por su id, sin ids repetidos', () => {
    const ids = NORMATIVA_VIGENTE.sources.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(getFuente(id).id).toBe(id)
  })

  it('falla con un id que no existe', () => {
    expect(() => getFuente('no-existe' as FuenteId)).toThrow()
  })
})

describe('checkRulesFreshness', () => {
  it('no avisa mientras el último ejercicio cerrado es el de las reglas', () => {
    const r = checkRulesFreshness(new Date(2026, 11, 31), 2025)
    expect(r.latestClosedTaxYear).toBe(2025)
    expect(r.outdated).toBe(false)
  })

  it('avisa en cuanto cierra un ejercicio posterior al de las reglas', () => {
    const r = checkRulesFreshness(new Date(2027, 0, 1), 2025)
    expect(r.latestClosedTaxYear).toBe(2026)
    expect(r.outdated).toBe(true)
  })

  it('no avisa con reglas más nuevas que el último ejercicio cerrado', () => {
    expect(checkRulesFreshness(new Date(2025, 5, 1), 2025).outdated).toBe(false)
  })

  it('usa por defecto el ejercicio del motor activo', () => {
    expect(checkRulesFreshness(new Date(2026, 5, 1)).rulesTaxYear).toBe(RULES_TAX_YEAR)
  })
})
