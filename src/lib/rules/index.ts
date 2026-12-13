export * from './types'
export {
  applyRulesIrpf2025,
  type Irpf2025Options,
  RULES_VERSION,
} from './rules_IRPF_2025'
export { computeFifoGains, FIFO_ENGINE_VERSION } from './fifo'
export type { FifoResult } from './fifo'
export { computeGastosAdministracionDeposito, GASTOS_CASILLA } from './gastos'
export type { GastosResult } from './gastos'
export { computeIntereses, INTERESES_CASILLA } from './intereses'
export type { InteresesResult } from './intereses'
export {
  applyOwnershipShare,
  formatPorcentaje,
  isValidPorcentaje,
  isValidTitularidad,
  ownershipShare,
  parsePorcentaje,
  PORCENTAJE_POR_DEFECTO,
  TITULARIDAD_UNICA,
} from './titularidad'
export type { ModoTitularidad, Titularidad } from './titularidad'
export { getTreatyInfo, TREATY_RATES_IRPF_2025 } from './treaty-rates'
export type { TreatyInfo } from './treaty-rates'
export { computeIbkrEquivalence } from './ibkr-equivalence'
export type { IbkrEquivalenceView } from './ibkr-equivalence'
export { getCountryName, COUNTRY_NAMES_ES } from './country-names'
export { NORMATIVA_IRPF_2025 } from './normativa'
export type { FuenteId, FuenteNormativa, NormativaInfo } from './normativa'
export {
  applyRules,
  checkRulesFreshness,
  getFuente,
  getNormativa,
  getRulesVersion,
  LATEST_RULES_TAX_YEAR,
  RULES_ENGINES,
  selectRulesEngine,
  TITULARIDAD_NOTICE_CODE,
} from './engines'
export type { RulesEngine, RulesFreshness, RulesOptions, RulesSelection } from './engines'
