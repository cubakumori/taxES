/**
 * Tipos de salida del motor de reglas IRPF. Describen el "resumen Renta Web":
 * qué poner en cada casilla, qué ir a cada apartado de deducciones, qué avisos
 * levantar.
 *
 * Versionados por ejercicio para aislar cambios normativos. La misma estructura
 * debe valer para `rules_IRPF_2025`, `rules_IRPF_2026`, etc.
 */

import type { Titularidad } from './titularidad'
import type { IsoDate, CountryCode } from '../parser/types'

/**
 * Rendimientos del capital mobiliario integrables en la base del ahorro,
 * bloque "Dividendos y demás rendimientos por la participación en fondos propios".
 * Renta Web — casilla 0029 (ejercicio 2025).
 */
export interface IrpfCasillaDividendos {
  casilla: '0029'
  label: string
  /** Suma de todos los dividendos brutos tributables (EUR), español y extranjero. */
  ingresosIntegros: number
  /** SOLO retenciones practicadas en España. Las extranjeras NO van aquí. */
  retenciones: number
}

/** Fila por país en la deducción por doble imposición internacional. */
export interface IrpfCountrySummary {
  country: CountryCode
  dividendCount: number
  /** Bruto tributable de dividendos de este país (EUR). */
  grossEur: number
  /** Retención realmente practicada (EUR). */
  withheldEur: number
  /** Tipo del convenio de doble imposición (0.15 = 15 %). 0 si no hay convenio. */
  treatyRate: number
  /** Límite máximo deducible según convenio = grossEur × treatyRate. */
  withholdingCapEur: number
  /** Importe deducible = min(withheldEur, withholdingCapEur). */
  deductibleEur: number
  /** Excedente no recuperable vía IRPF = withheldEur − deductibleEur. */
  excessEur: number
  hasTreaty: boolean
  treatySource?: string
  treatyNote?: string
}

/**
 * Deducción por doble imposición internacional, rentas incluidas en la base
 * del ahorro (bloque "rendimientos netos reducidos del capital mobiliario
 * obtenidos en el extranjero").
 */
export interface IrpfDoubleTaxationDeduction {
  /**
   * Rendimiento NETO del capital mobiliario obtenido en el extranjero (EUR):
   * `rendimientosIntegrosEur − gastosAtribuidosEur`, nunca negativo. Es lo
   * que pide Renta Web en la deducción (ayuda AEAT 8.7.3.1).
   */
  rendimientosEur: number
  /** Suma de dividendos brutos extranjeros (≠ ES) tributables en EUR. */
  rendimientosIntegrosEur: number
  /**
   * Gastos de custodia deducibles atribuidos a valores extranjeros (o sin
   * valor identificado) que minoran `rendimientosIntegrosEur`. Ver
   * `IrpfGastosDeducibles.atribuidosExtranjeroEur`.
   */
  gastosAtribuidosEur: number
  /** Suma de deducibles aplicados tras límite de convenio por país. */
  impuestoSatisfechoEur: number
  /** Suma de excedentes no recuperables. */
  impuestoExcedenteEur: number
  porPais: IrpfCountrySummary[]
}

/** Aviso generado por el motor de reglas durante el cálculo. */
export interface IrpfNotice {
  severity: 'info' | 'warn' | 'error'
  code: string
  message: string
  /** Código de país al que se ancla el aviso (permite enlazarlo con su fila en la tabla por país). */
  anchorCountry?: CountryCode
}

/** Snapshot del rango temporal que cubre el resumen. */
export interface IrpfPeriod {
  taxYear: number
  from: IsoDate
  to: IsoDate
  /** Eventos excluidos por caer fuera del ejercicio fiscal. */
  eventsExcluded: number
}

/**
 * Una venta con su base de coste FIFO matcheada. Equivale a una fila del
 * apartado "Ganancias y pérdidas patrimoniales derivadas de la transmisión de
 * valores negociados".
 */
export interface IrpfGainLossRow {
  saleDate: IsoDate
  symbol: string
  isin?: string
  name?: string
  countryOfIssuer?: CountryCode
  quantity: number
  /** Valor de transmisión = proceeds brutos − comisiones de venta (EUR). */
  saleProceedsEur: number
  /** Valor de adquisición = suma coste FIFO consumido + comisiones de compra − ROC acumulado (EUR). */
  acquisitionCostEur: number
  /** Ganancia (positiva) o pérdida (negativa) patrimonial en EUR. */
  gainLossEur: number
  /** Rango de fechas de los lotes FIFO consumidos (solo informativo). */
  acquisitionFrom?: IsoDate
  acquisitionTo?: IsoDate
  /**
   * `true` si al consumir lotes no había buy previo suficiente: el coste
   * faltante se toma como 0. Indicador de que el usuario debe completar
   * cost basis manualmente (compras anteriores a los extractos cargados).
   */
  hasIncompleteBasis: boolean
  /**
   * `true` si el motor detecta un posible supuesto de regla anti-elusión
   * (2 meses mercado español / 1 año extranjero): pérdida realizada habiendo
   * (a) títulos del mismo ISIN comprados dentro de la ventana anterior que
   * siguen en cartera tras la venta, o (b) una recompra dentro de la ventana
   * posterior. Solo aviso; el motor NO difiere la pérdida automáticamente.
   */
  antiElusionFlag: boolean
  /**
   * `true` si la venta, o alguna de las compras que la respaldan, no pudo
   * convertirse a euros (sin tipo de cambio BCE). Los importes de la fila NO
   * son fiables y la fila queda FUERA de los totales del resumen.
   */
  hasMissingFx: boolean
  /**
   * La venta o alguna de las compras que forman su coste se convirtió a euros
   * con un tipo de cambio introducido a mano.
   */
  usesManualFx: boolean
}

/** Resumen de plusvalías/minusvalías por transmisión de valores. */
export interface IrpfGainLossSummary {
  label: string
  /** Nota sobre qué casilla(s) concretas usar en Renta Web del ejercicio. */
  casillaNote: string
  totalValorTransmisionEur: number
  totalValorAdquisicionEur: number
  /** Suma de ganancias positivas. */
  totalGananciasEur: number
  /** Suma absoluta de pérdidas. */
  totalPerdidasEur: number
  /** Neto = ganancias − pérdidas. */
  netoEur: number
  /**
   * Ventas del ejercicio excluidas de los totales anteriores por no tener tipo
   * de cambio (`hasMissingFx`). Si es > 0, los totales están INCOMPLETOS.
   */
  rowsExcludedMissingFx: number
  rows: IrpfGainLossRow[]
}

/**
 * A qué rendimientos se atribuye una comisión a efectos de la doble imposición:
 * - `foreign`: el valor identificado es extranjero (ISIN ≠ ES).
 * - `spain`: el valor identificado es español.
 * - `unknown`: el extracto no permite saber de qué valor es. Se trata como
 *   extranjero (criterio conservador: minora la renta extranjera y, con ella,
 *   el límite de la deducción por doble imposición).
 */
export type IrpfGastoAttribution = 'foreign' | 'spain' | 'unknown'

/** Una comisión de la sección «Tarifas» del extracto, línea a línea. */
export interface IrpfGastoRow {
  /** Id del `FeeEvent` de origen. */
  eventId: string
  date: IsoDate
  feeType: 'custody' | 'adr-fee'
  /** Descripción tal como aparece en el extracto. */
  description: string
  symbol?: string
  isin?: string
  /** País del valor, si se ha identificado. */
  country?: CountryCode
  attribution: IrpfGastoAttribution
  currency: string
  /**
   * Coste en la divisa original, en positivo. Una devolución de comisión
   * aparece en negativo y resta.
   */
  amount: number
  /** Tipo de cambio aplicado (1 unidad de `currency` → EUR); 0 si falta. */
  fxRate: number
  /** Coste en EUR (mismo signo que `amount`). 0 y SIN significado si `hasMissingFx`. */
  eur: number
  /** Sin tipo de cambio a euros: la fila queda FUERA de los totales. */
  hasMissingFx: boolean
  /** El tipo de cambio lo introdujo el usuario a mano (no es del BCE). */
  fxManual: boolean
  /** Sección del extracto de la que procede (auditoría). */
  section: string
  /** Fila de datos dentro de la sección, 0-indexed (`Provenance.rowIndex`). */
  rowIndex: number
}

/** Importe pendiente de convertir a euros, agregado por divisa. */
export interface IrpfPendingFx {
  currency: string
  /** Número de comisiones afectadas. */
  count: number
  /** Suma de los costes en la divisa original. */
  amount: number
}

/** Un grupo de comisiones del ejercicio (custodia o ADR) con su total. */
export interface IrpfGastoGroup {
  /**
   * Suma en EUR de las filas con tipo de cambio (nunca negativa). Si
   * `rowsExcludedMissingFx` > 0, está INCOMPLETA.
   */
  totalEur: number
  /** Comisiones del ejercicio, ordenadas por fecha. */
  rows: IrpfGastoRow[]
  /** Filas sin tipo de cambio, excluidas de `totalEur`. */
  rowsExcludedMissingFx: number
  /** Lo que falta por convertir a mano, por divisa. */
  pendingFx: IrpfPendingFx[]
}

/**
 * Gastos de administración y depósito de valores negociables (art. 26.1.a
 * LIRPF), únicos gastos deducibles de los rendimientos del capital mobiliario
 * de la base del ahorro. En Renta Web se introducen en la ventana de alta de
 * los dividendos (casilla 0029, campo «Gastos de administración y depósito de
 * valores negociables») y el programa los lleva a la casilla 0037.
 */
export interface IrpfGastosDeducibles {
  casilla: '0037'
  label: string
  /** Dónde se introducen en Renta Web y fuente de la numeración. */
  casillaNote: string
  /** Comisiones de custodia del ejercicio: total CALCULADO y deducible. */
  custodia: IrpfGastoGroup
  /**
   * Comisiones de ADR del ejercicio: posible gasto deducible, interpretable.
   * NO se suman al total ni minoran la renta extranjera.
   */
  adr: IrpfGastoGroup
  /**
   * Parte de `custodia.totalEur` atribuida a valores extranjeros o sin valor
   * identificado. Minora los rendimientos netos del extranjero de la
   * deducción por doble imposición.
   */
  atribuidosExtranjeroEur: number
  /** Comisiones de custodia o ADR fechadas fuera del ejercicio: no cuentan. */
  eventsOutsideYear: number
}

/** Un interés cobrado, con su trazabilidad hasta la fila del extracto. */
export interface IrpfInteresRow {
  eventId: string
  date: IsoDate
  description: string
  /** Cuenta, cupón de bono u otro (p. ej. intereses de posiciones cortas). */
  source: 'cash-account' | 'margin' | 'bond-coupon' | 'other'
  currency: string
  amount: number
  fxRate: number
  /** 0 sin significado si `hasMissingFx`. */
  eur: number
  hasMissingFx: boolean
  /** El tipo de cambio lo introdujo el usuario a mano (no es del BCE). */
  fxManual: boolean
  section: string
  /** 0-indexed, como `Provenance.rowIndex`. */
  rowIndex: number
}

/**
 * Intereses de cuentas, depósitos y activos financieros en general (casilla
 * 0027 del modelo 100 de 2025). En Renta Web se dan de alta en su propia
 * ventana, con «Ingresos íntegros» y «Retenciones»; a los intereses de
 * cuentas y depósitos no se les puede restar ningún gasto.
 */
export interface IrpfIntereses {
  casilla: '0027'
  label: string
  casillaNote: string
  /** Suma en euros de los intereses cobrados del ejercicio con tipo de cambio. */
  ingresosIntegros: number
  /**
   * Retenciones practicadas en España. IBKR no las practica: siempre 0. Las
   * retenciones en origen sobre intereses no van aquí (aviso del parser).
   */
  retenciones: number
  rows: IrpfInteresRow[]
  /** Intereses del ejercicio sin tipo de cambio: fuera de `ingresosIntegros`. */
  rowsExcludedMissingFx: number
  pendingFx: IrpfPendingFx[]
  /** Intereses fechados fuera del ejercicio (criterio de la fecha de abono). */
  eventsOutsideYear: number
}

/** Resumen IRPF completo — salida del motor de reglas. */
export interface IrpfSummary {
  taxYear: number
  accountId?: string
  baseCurrency: string
  period: IrpfPeriod
  casillaDividendos: IrpfCasillaDividendos
  dobleImposicionInternacional: IrpfDoubleTaxationDeduction
  /**
   * Plusvalías/minusvalías FIFO. `undefined` si no hubo ventas en el ejercicio.
   */
  plusvalias?: IrpfGainLossSummary
  /**
   * Gastos de administración y depósito. `undefined` si el extracto no trae
   * comisiones de custodia ni de ADR (p. ej. solo se cargó el DividendReport,
   * que no incluye la sección «Tarifas»).
   */
  gastos?: IrpfGastosDeducibles
  /**
   * Intereses (casilla 0027). `undefined` si el extracto no trae intereses
   * cobrados (p. ej. solo se cargó el DividendReport).
   */
  intereses?: IrpfIntereses
  /**
   * Cuenta con varios titulares. Con `modo: 'separada'`, todos los importes
   * del resumen son ya la parte del titular (`porcentaje`). `undefined` con
   * un solo titular.
   */
  titularidad?: Titularidad
  avisos: IrpfNotice[]
  generadoEl: string
  motorReglasVersion: string
  /**
   * Ejercicio de las reglas aplicadas. Coincide con `taxYear` salvo que taxES
   * no tenga reglas de ese ejercicio (aviso `rules-year-mismatch`).
   */
  motorReglasEjercicio: number
  parserVersion: string
}
