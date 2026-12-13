/**
 * Qué normativa aplica el motor, cuándo se comprobó y contra qué fuentes.
 *
 * La app NO consulta la AEAT ni el BOE por sí sola: no hace peticiones de red
 * (los extractos no salen del navegador y la CSP solo permite `connect-src
 * 'self'`), y las reglas fiscales son código revisado y con tests, no algo que
 * se pueda reescribir en caliente. Lo que sí hace es decir con qué fuentes se
 * escribieron las reglas y avisar cuando el calendario deja la app atrasada:
 * en cuanto cierra un ejercicio posterior al de las reglas, toca revisar el
 * nuevo modelo 100 (Orden en el BOE) y el Manual Práctico de Renta.
 *
 * Al añadir `rules_IRPF_YYYY.ts`, añadir aquí su ficha con las fuentes del
 * ejercicio y la fecha de comprobación (un test lo exige).
 */

import type { IsoDate } from '../parser/types'
import { RULES_TAX_YEAR } from './rules_IRPF_2025'

export type FuenteId =
  | 'orden-modelo-100'
  | 'lirpf-art-26'
  | 'lirpf-art-80'
  | 'lirpf-arts-33-37'
  | 'manual-gastos'
  | 'manual-doble-imposicion'
  | 'ayuda-dividendos'
  | 'ayuda-doble-imposicion'
  | 'convenios'

export interface FuenteNormativa {
  /** Para enlazar la fuente desde las vistas con `getFuente()`. */
  id: FuenteId
  /** Título breve, tal como se muestra en la app. */
  label: string
  url: string
  /** Para qué usa taxES esta fuente. */
  usedFor: string
}

export interface NormativaInfo {
  /** Ejercicio al que corresponden las reglas. */
  taxYear: number
  /** Fecha de la última comprobación de las reglas contra las fuentes. */
  verifiedOn: IsoDate
  sources: FuenteNormativa[]
}

const LIRPF = 'https://www.boe.es/buscar/act.php?id=BOE-A-2006-20764'
const AEAT_MANUAL_2025 =
  'https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos/irpf-2025'
const AEAT_AYUDA_2025 =
  'https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-ayuda-presentacion/irpf-2025'

export const NORMATIVA_IRPF_2025: NormativaInfo = {
  taxYear: 2025,
  verifiedOn: '2026-12-13',
  sources: [
    {
      id: 'orden-modelo-100',
      label: 'Orden HAC/277/2026: modelo 100 del ejercicio 2025 (BOE)',
      url: 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-7041',
      usedFor: 'Numeración de las casillas (0029, 0037…)',
    },
    {
      id: 'lirpf-art-26',
      label: 'Ley 35/2006 del IRPF, art. 26: gastos deducibles (BOE, texto consolidado)',
      url: `${LIRPF}#a26`,
      usedFor: 'Gastos de administración y depósito',
    },
    {
      id: 'lirpf-art-80',
      label: 'Ley 35/2006 del IRPF, art. 80: doble imposición internacional (BOE)',
      url: `${LIRPF}#a80`,
      usedFor: 'Deducción por doble imposición',
    },
    {
      id: 'lirpf-arts-33-37',
      label: 'Ley 35/2006 del IRPF, arts. 33 y 37: ganancias patrimoniales (BOE)',
      url: `${LIRPF}#a37`,
      usedFor: 'FIFO y regla anti-elusión',
    },
    {
      id: 'manual-gastos',
      label: 'Manual Práctico de Renta 2025: gastos de administración y depósito (AEAT)',
      url: `${AEAT_MANUAL_2025}/c05-rendimientos-capital-mobiliario/rendimientos-integrar-base-imponible-ahorro/rendimientos-obtenidos-participacion-fondos-propios-entidad/gastos-deducibles-administracion-deposito.html`,
      usedFor: 'Qué gastos son deducibles',
    },
    {
      id: 'manual-doble-imposicion',
      label: 'Manual Práctico de Renta 2025: deducción por doble imposición internacional (AEAT)',
      url: `${AEAT_MANUAL_2025}/c18-cuota-liquida-resultante-autoliquidacion/deducciones-cuota-liquida-total/deduccion-doble-imposicion-internacional/objeto-regimen-general-deduccion.html`,
      usedFor: 'Límites de la deducción',
    },
    {
      id: 'ayuda-dividendos',
      label: 'Ayuda de Renta Web 2025, 7.2.3.3: dividendos (AEAT)',
      url: `${AEAT_AYUDA_2025}/7-cumplimentacion-irpf/7_2-rendimientos-capital-mobiliario/7_2_3-rendimientos-capital-mobiliario-integrar-imponible/7_2_3_3-dividendos-demas-rendimientos.html`,
      usedFor: 'Campos de la ventana de alta de dividendos',
    },
    {
      id: 'ayuda-doble-imposicion',
      label: 'Ayuda de Renta Web 2025, 8.7.3.1: doble imposición (AEAT)',
      url: `${AEAT_AYUDA_2025}/8-cumplimentacion-irpf/8_7-cuota-liquida-cuota-resultante-autoliquidacion/8_7_3-cuota-resultante-autoliquidacion/8_7_3_1-deduccion-doble-imposicion-internacional.html`,
      usedFor: 'Qué importes pide Renta Web en la deducción',
    },
    {
      id: 'convenios',
      label: 'Convenios de doble imposición vigentes (Ministerio de Hacienda)',
      url: 'https://www.hacienda.gob.es/es-ES/Normativa%20y%20doctrina/Normativa/CDI/Paginas/CDI.aspx',
      usedFor: 'Topes de retención por país',
    },
  ],
}

/** Ficha de la normativa que aplica el motor activo. */
export const NORMATIVA_VIGENTE: NormativaInfo = NORMATIVA_IRPF_2025

/**
 * Fuente oficial del motor activo, para enlazarla junto a la cifra que
 * justifica. Así las URLs de cada ejercicio viven en un solo sitio.
 */
export function getFuente(id: FuenteId): FuenteNormativa {
  const fuente = NORMATIVA_VIGENTE.sources.find((s) => s.id === id)
  if (!fuente) throw new Error(`Fuente normativa desconocida: ${id}`)
  return fuente
}

export interface RulesFreshness {
  /** Ejercicio de las reglas incluidas en la app. */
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
 * Compara el ejercicio de las reglas con el calendario. No necesita red: en
 * cuanto termina un ejercicio posterior al de las reglas, la app está
 * atrasada para la siguiente declaración, publique la AEAT cuando publique.
 */
export function checkRulesFreshness(
  today: Date,
  rulesTaxYear: number = RULES_TAX_YEAR,
): RulesFreshness {
  const latestClosedTaxYear = today.getFullYear() - 1
  return {
    rulesTaxYear,
    latestClosedTaxYear,
    outdated: latestClosedTaxYear > rulesTaxYear,
  }
}
