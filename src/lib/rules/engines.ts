/**
 * Motores de reglas disponibles (uno por ejercicio) y elección del motor que
 * corresponde a cada extracto.
 *
 * Las casillas se renumeran y la normativa cambia cada año, así que cada
 * ejercicio tiene su `rules_IRPF_YYYY.ts` y su ficha de fuentes en
 * `normativa.ts`. `applyRules()` aplica el motor del ejercicio del extracto;
 * si taxES aún no lo tiene (p. ej. un extracto de 2026 antes de que se
 * publique el modelo 100 de 2026), aplica el más cercano y lo avisa.
 *
 * Al añadir un ejercicio: escribir `rules_IRPF_YYYY.ts`, su ficha
 * `NORMATIVA_IRPF_YYYY` y registrar ambos en `RULES_ENGINES`.
 */

import type { StatementDocument } from '../parser/types'
import {
  NORMATIVA_IRPF_2025,
  type FuenteId,
  type FuenteNormativa,
  type NormativaInfo,
} from './normativa'
import {
  applyRulesIrpf2025,
  RULES_TAX_YEAR as TAX_YEAR_2025,
  RULES_VERSION as VERSION_2025,
  type Irpf2025Options,
} from './rules_IRPF_2025'
import { applyOwnershipShare, formatPorcentaje, ownershipShare, type Titularidad } from './titularidad'
import type { IrpfNotice, IrpfSummary } from './types'

/** Opciones comunes a todos los motores (extractos de otros ejercicios). */
export type RulesOptions = Irpf2025Options & {
  /**
   * Cuenta con varios titulares. Con declaración por separado, todos los
   * importes se reducen a la parte del titular antes de aplicar las reglas.
   * Sin indicar, un solo titular.
   */
  titularidad?: Titularidad
}

export interface RulesEngine {
  taxYear: number
  /** Versión del motor, p. ej. `IRPF_2025_v0.4.0`. */
  version: string
  /** Fuentes oficiales contra las que se escribió y su fecha de comprobación. */
  normativa: NormativaInfo
  apply: (doc: StatementDocument, options?: RulesOptions) => IrpfSummary
}

/** Ordenados por ejercicio, de más antiguo a más reciente. */
export const RULES_ENGINES: readonly [RulesEngine, ...RulesEngine[]] = [
  {
    taxYear: TAX_YEAR_2025,
    version: VERSION_2025,
    normativa: NORMATIVA_IRPF_2025,
    apply: applyRulesIrpf2025,
  },
]

/** Ejercicio del motor más reciente que incluye la app. */
export const LATEST_RULES_TAX_YEAR: number = Math.max(...RULES_ENGINES.map((e) => e.taxYear))

export interface RulesSelection {
  engine: RulesEngine
  /** `false` si taxES no tiene reglas de ese ejercicio y se usa otro. */
  exact: boolean
}

/**
 * Motor para un ejercicio: el suyo si existe; si no, el más reciente anterior
 * (las reglas vigentes que más se le parecen); y si el ejercicio es anterior a
 * todos, el más antiguo.
 */
export function selectRulesEngine(
  taxYear: number,
  engines: readonly [RulesEngine, ...RulesEngine[]] = RULES_ENGINES,
): RulesSelection {
  const exact = engines.find((e) => e.taxYear === taxYear)
  if (exact) return { engine: exact, exact: true }
  const earlier = engines.filter((e) => e.taxYear < taxYear)
  const engine = earlier.length > 0 ? earlier[earlier.length - 1]! : engines[0]
  return { engine, exact: false }
}

/**
 * Aplica al extracto el motor de su ejercicio. Si no existe, aplica el más
 * cercano y antepone el aviso `rules-year-mismatch`.
 */
export function applyRules(
  doc: StatementDocument,
  options: RulesOptions = {},
  engines: readonly [RulesEngine, ...RulesEngine[]] = RULES_ENGINES,
): IrpfSummary {
  const { engine, exact } = selectRulesEngine(doc.taxYear, engines)
  const { titularidad, ...engineOptions } = options
  const share = ownershipShare(titularidad)
  const scale = (d: StatementDocument) => applyOwnershipShare(d, share)
  const summary = engine.apply(scale(doc), {
    ...engineOptions,
    ...(engineOptions.priorDocs && { priorDocs: engineOptions.priorDocs.map(scale) }),
    ...(engineOptions.laterDocs && { laterDocs: engineOptions.laterDocs.map(scale) }),
  })

  const avisos: IrpfNotice[] = []
  if (!exact) {
    const available = engines.map((e) => e.taxYear).join(', ')
    avisos.push({
      severity: 'warn',
      code: 'rules-year-mismatch',
      message: `Este extracto es del ejercicio ${doc.taxYear}, pero taxES no incluye las reglas de ese ejercicio (solo las de ${available}). Se han aplicado las de ${engine.taxYear}, las más cercanas. Los números de casilla, los límites de convenio y los criterios pueden ser distintos en ${doc.taxYear}: contrástalos con el Manual Práctico de Renta de ese año antes de usar estas cifras.`,
    })
  }
  const notice = titularidadNotice(titularidad)
  if (notice) avisos.push(notice)
  const multi = titularidad !== undefined && titularidad.modo !== 'unico'
  if (avisos.length === 0 && !multi) return summary
  return {
    ...summary,
    ...(multi && { titularidad }),
    avisos: [...avisos, ...summary.avisos],
  }
}

/** Código del aviso que explica de quién son los importes del resumen. */
export const TITULARIDAD_NOTICE_CODE = 'titularidad'

function titularidadNotice(t: Titularidad | undefined): IrpfNotice | null {
  if (!t || t.modo === 'unico') return null
  if (t.modo === 'conjunta') {
    return {
      severity: 'info',
      code: TITULARIDAD_NOTICE_CODE,
      message:
        'Cuenta con varios titulares y declaración conjunta: los importes son los de la cuenta completa y van todos en la misma declaración.',
    }
  }
  return {
    severity: 'info',
    code: TITULARIDAD_NOTICE_CODE,
    message: `Cuenta con varios titulares y declaración por separado: todos los importes son tu parte, el ${formatPorcentaje(t.porcentaje)} de lo que figura en los extractos. Cada titular declara su porcentaje de los ingresos, las retenciones y los gastos (art. 11 LIRPF).`,
  }
}

/** Ficha de normativa del motor de un ejercicio (por defecto, el más reciente). */
export function getNormativa(taxYear: number = LATEST_RULES_TAX_YEAR): NormativaInfo {
  return selectRulesEngine(taxYear).engine.normativa
}

/** Versión del motor de un ejercicio (por defecto, el más reciente). */
export function getRulesVersion(taxYear: number = LATEST_RULES_TAX_YEAR): string {
  return selectRulesEngine(taxYear).engine.version
}

/**
 * Fuente oficial para enlazarla junto a la cifra que justifica. Los títulos y
 * las URLs llevan el ejercicio, así que viven en la ficha de cada motor.
 */
export function getFuente(id: FuenteId, taxYear?: number): FuenteNormativa {
  const fuente = getNormativa(taxYear).sources.find((s) => s.id === id)
  if (!fuente) throw new Error(`Fuente normativa desconocida: ${id}`)
  return fuente
}

export interface RulesFreshness {
  /** Ejercicio del motor más reciente que incluye la app. */
  rulesTaxYear: number
  /**
   * Último ejercicio cerrado en la fecha consultada: el que se declara en la
   * campaña de Renta de ese año natural.
   */
  latestClosedTaxYear: number
  /** `true` si ya ha cerrado un ejercicio posterior al de las reglas. */
  outdated: boolean
}

/**
 * Compara el motor más reciente con el calendario. No necesita red: en cuanto
 * termina un ejercicio posterior al de las reglas, la app está atrasada para
 * la siguiente declaración, publique la AEAT cuando publique.
 */
export function checkRulesFreshness(
  today: Date,
  rulesTaxYear: number = LATEST_RULES_TAX_YEAR,
): RulesFreshness {
  const latestClosedTaxYear = today.getFullYear() - 1
  return {
    rulesTaxYear,
    latestClosedTaxYear,
    outdated: latestClosedTaxYear > rulesTaxYear,
  }
}
