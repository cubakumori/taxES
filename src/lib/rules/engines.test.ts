import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_STATEMENT_WITH_BUYS_2024,
  DIVIDEND_REPORT_BASIC_2025,
} from '../__fixtures__'
import { parseIbkrActivityStatement } from '../parser/ibkr/activity-statement'
import { parseIbkrDividendReport } from '../parser/ibkr/dividend-report'
import {
  applyRules,
  checkRulesFreshness,
  LATEST_RULES_TAX_YEAR,
  RULES_ENGINES,
  selectRulesEngine,
  type RulesEngine,
} from './engines'
import type { IrpfSummary } from './types'

/** Motor de prueba que solo deja huella de qué ejercicio se aplicó. */
function fakeEngine(taxYear: number): RulesEngine {
  return {
    taxYear,
    version: `IRPF_${taxYear}_test`,
    normativa: { ...RULES_ENGINES[0].normativa, taxYear },
    apply: (doc) =>
      ({
        ...RULES_ENGINES[0].apply(doc),
        motorReglasVersion: `IRPF_${taxYear}_test`,
        motorReglasEjercicio: taxYear,
      }) satisfies IrpfSummary,
  }
}

const TWO_ENGINES = [fakeEngine(2025), fakeEngine(2026)] as const

describe('selectRulesEngine', () => {
  it('elige el motor del ejercicio cuando existe', () => {
    expect(selectRulesEngine(2025, TWO_ENGINES)).toMatchObject({ exact: true, engine: { taxYear: 2025 } })
    expect(selectRulesEngine(2026, TWO_ENGINES)).toMatchObject({ exact: true, engine: { taxYear: 2026 } })
  })

  it('para un ejercicio posterior a todos, usa el más reciente', () => {
    expect(selectRulesEngine(2027, TWO_ENGINES)).toMatchObject({ exact: false, engine: { taxYear: 2026 } })
  })

  it('para un ejercicio anterior a todos, usa el más antiguo', () => {
    expect(selectRulesEngine(2024, TWO_ENGINES)).toMatchObject({ exact: false, engine: { taxYear: 2025 } })
  })

  it('los motores registrados están ordenados y sin ejercicios repetidos', () => {
    const years = RULES_ENGINES.map((e) => e.taxYear)
    expect(years).toEqual([...years].sort((a, b) => a - b))
    expect(new Set(years).size).toBe(years.length)
    expect(LATEST_RULES_TAX_YEAR).toBe(years[years.length - 1])
  })
})

describe('applyRules', () => {
  it('aplica el motor del ejercicio sin avisar', () => {
    const irpf = applyRules(parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025))
    expect(irpf.motorReglasEjercicio).toBe(2025)
    expect(irpf.avisos.some((a) => a.code === 'rules-year-mismatch')).toBe(false)
  })

  it('con un extracto de un ejercicio sin reglas, aplica las más cercanas y avisa primero', () => {
    const doc2024 = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_BUYS_2024)
    const irpf = applyRules(doc2024)
    expect(irpf.taxYear).toBe(2024)
    expect(irpf.motorReglasEjercicio).toBe(2025)
    const notice = irpf.avisos[0]
    expect(notice?.code).toBe('rules-year-mismatch')
    expect(notice?.severity).toBe('warn')
    expect(notice?.message).toContain('2024')
    expect(notice?.message).toContain('2025')
  })

  it('con dos motores, un extracto de 2026 usa el de 2026', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const doc2026 = { ...doc, taxYear: 2026 }
    const irpf = applyRules(doc2026, {}, TWO_ENGINES)
    expect(irpf.motorReglasEjercicio).toBe(2026)
    expect(irpf.avisos.some((a) => a.code === 'rules-year-mismatch')).toBe(false)
  })

  it('el aviso nombra los ejercicios disponibles', () => {
    const doc = { ...parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025), taxYear: 2027 }
    const irpf = applyRules(doc, {}, TWO_ENGINES)
    expect(irpf.motorReglasEjercicio).toBe(2026)
    expect(irpf.avisos[0]?.message).toContain('2025, 2026')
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

  it('usa por defecto el motor más reciente', () => {
    expect(checkRulesFreshness(new Date(2026, 5, 1)).rulesTaxYear).toBe(LATEST_RULES_TAX_YEAR)
  })
})
