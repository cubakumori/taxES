import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_STATEMENT_BASIC_2025,
  ACTIVITY_STATEMENT_WITH_INTEREST_EN_2025,
} from '../../__fixtures__'
import { BCE_FIRST_DATE, BCE_LAST_DATE } from '../../fx/bce'
import {
  type CashTransactionEvent,
  type FeeEvent,
  isFxMissing,
  type TradeEvent,
} from '../types'
import { parseIbkrActivityStatement, UnsupportedStatementLanguageError } from './activity-statement'

describe('parseIbkrActivityStatement', () => {
  it('extrae la info de cuenta y período', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_BASIC_2025)
    expect(doc.accountInfo.accountId).toBe('U…234')
    expect(doc.accountInfo.baseCurrency).toBe('EUR')
    expect(doc.accountInfo.periodFrom).toBe('2025-01-01')
    expect(doc.accountInfo.periodTo).toBe('2025-12-31')
    expect(doc.taxYear).toBe(2025)
  })

  it('parsea los trades con dirección correcta', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_BASIC_2025)
    const trades = doc.events.filter(
      (e): e is TradeEvent => e.kind === 'trade',
    )
    expect(trades).toHaveLength(2)
    expect(trades.every((t) => t.side === 'buy')).toBe(true)
    const eng = trades.find((t) => t.instrument.symbol === 'ENG')
    expect(eng?.quantity).toBe(50)
    expect(eng?.gross.currency).toBe('EUR')
    expect(eng?.gross.eur).toBeCloseTo(700, 2)
  })

  it('enriquece el instrumento con ISIN y país emisor desde el catálogo', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_BASIC_2025)
    const trades = doc.events.filter(
      (e): e is TradeEvent => e.kind === 'trade',
    )
    const mo = trades.find((t) => t.instrument.symbol === 'MO')
    expect(mo?.instrument.isin).toBe('US02209S1033')
    expect(mo?.instrument.countryOfIssuer).toBe('US')
    expect(mo?.instrument.name).toBe('ALTRIA GROUP INC')
  })

  it('clasifica fees por tipo (custody, adr-fee)', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_BASIC_2025)
    const fees = doc.events.filter((e): e is FeeEvent => e.kind === 'fee')
    expect(fees).toHaveLength(2)
    const custody = fees.find((f) => f.feeType === 'custody')
    const adr = fees.find((f) => f.feeType === 'adr-fee')
    expect(custody).toBeDefined()
    expect(adr).toBeDefined()
  })

  it('extrae movimientos de caja', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_BASIC_2025)
    const cash = doc.events.filter(
      (e): e is CashTransactionEvent => e.kind === 'cash-transaction',
    )
    expect(cash).toHaveLength(1)
    expect(cash[0].txType).toBe('deposit')
    expect(cash[0].amount.eur).toBeCloseTo(1000, 2)
  })

  it('extrae los sourceTotals desde las filas "Total … en EUR"', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_BASIC_2025)
    expect(doc.sourceTotals?.dividendGrossEur).toBeCloseTo(119.95, 2)
    expect(doc.sourceTotals?.withholdingEur).toBeCloseTo(19.4, 2)
  })

  it('resuelve FX a EUR vía BCE para divisas soportadas (USD)', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_BASIC_2025)
    const trades = doc.events.filter(
      (e): e is TradeEvent => e.kind === 'trade',
    )
    const moTrade = trades.find(
      (t) => t.instrument.symbol === 'MO' && t.gross.currency === 'USD',
    )
    // El trade MO tiene Productos 550 USD. Con BCE USD ~1.05-1.10 EUR → eur ~500-525.
    expect(moTrade).toBeDefined()
    expect(moTrade!.gross.eur).toBeGreaterThan(400)
    expect(moTrade!.gross.eur).toBeLessThan(600)
    expect(moTrade!.gross.fxRate).toBeGreaterThan(0)
  })

  it('no emite fx-rate-missing cuando todas las divisas están soportadas', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_BASIC_2025)
    const fxMissing = doc.warnings.filter((w) => w.code === 'fx-rate-missing')
    expect(fxMissing).toHaveLength(0)
  })
})

/**
 * Informe mínimo con operaciones en divisa. Las fechas de 2019 son anteriores
 * al histórico BCE incluido (empieza en 2020), así que el test no depende de
 * hasta cuándo lleguen los tipos el día que se ejecute.
 */
const statementWithTrades = (currency: string): string => `Statement,Header,Nombre del campo,Valor del campo
Statement,Data,BrokerName,Interactive Brokers Ireland Limited
Statement,Data,Title,Informe de actividad
Statement,Data,Period,"Enero 1, 2019 - Diciembre 31, 2019"
Información sobre la cuenta,Header,Nombre del campo,Valor del campo
Información sobre la cuenta,Data,Cuenta,U00001234
Información sobre la cuenta,Data,Divisa base,EUR
Información de instrumento financiero,Header,Categoría de activo,Símbolo,Descripción,Conid,Id. de seguridad,Underlying,Merc. de cotización,Multiplicador,Tipo,Código
Información de instrumento financiero,Data,Acciones,MO,ALTRIA GROUP INC,456,US02209S1033,MO,NYSE,1,COMMON,
Operaciones,Header,DataDiscriminator,Categoría de activo,Divisa,Símbolo,Fecha/Hora,Cantidad,Precio trans.,Precio de cier.,Productos,Tarifa/com.,Básico,PyG realizadas,MTM P/G,Código
Operaciones,Data,Order,Acciones,${currency},MO,"2019-03-01, 10:00:00",10,50.00,50.50,-500.00,-1.00,501.00,0,5.00,O
Operaciones,Data,Order,Acciones,${currency},MO,"2019-06-14, 10:00:00",10,55.00,55.50,550.00,-1.00,549.00,48.00,5.00,O
`

describe('parseIbkrActivityStatement — divisa sin tipo de cambio', () => {
  it('fecha fuera del histórico BCE: importes marcados como no convertidos y aviso warn', () => {
    const doc = parseIbkrActivityStatement(statementWithTrades('USD'))
    const trades = doc.events.filter((e): e is TradeEvent => e.kind === 'trade')
    expect(trades).toHaveLength(2)
    for (const t of trades) {
      expect(isFxMissing(t.gross)).toBe(true)
      expect(t.gross.eur).toBe(0)
    }

    const warnings = doc.warnings.filter((w) => w.code === 'fx-rate-missing')
    expect(warnings).toHaveLength(1)
    expect(warnings[0].severity).toBe('warn')
    // Cuenta movimientos (2 operaciones), no cada importe de cada operación.
    expect(warnings[0].message).toContain('2 movimiento(s)')
    expect(warnings[0].message).toContain(BCE_FIRST_DATE)
    expect(warnings[0].message).toContain(BCE_LAST_DATE)
  })

  it('divisa que el BCE no publica (TWD): aviso fx-currency-unsupported', () => {
    const doc = parseIbkrActivityStatement(statementWithTrades('TWD'))
    const warnings = doc.warnings.filter((w) => w.code === 'fx-currency-unsupported')
    expect(warnings).toHaveLength(1)
    expect(warnings[0].severity).toBe('warn')
    expect(warnings[0].message).toContain('2 movimiento(s)')
    expect(doc.warnings.some((w) => w.code === 'fx-rate-missing')).toBe(false)
  })

  it('un importe en EUR o igual a 0 nunca cuenta como «sin tipo»', () => {
    expect(isFxMissing({ amount: 10, currency: 'EUR', eur: 10, fxRate: 1, fxDate: '2025-01-02' })).toBe(false)
    expect(isFxMissing({ amount: 0, currency: 'USD', eur: 0, fxRate: 0, fxDate: '2025-01-02' })).toBe(false)
    expect(isFxMissing({ amount: 10, currency: 'USD', eur: 0, fxRate: 0, fxDate: '2025-01-02' })).toBe(true)
  })
})

describe('parseIbkrActivityStatement — idioma del informe', () => {
  // Informe en inglés sintético: solo los nombres de sección importan.
  const ENGLISH = `Statement,Header,Field Name,Field Value
Statement,Data,BrokerName,Interactive Brokers Ireland Limited
Statement,Data,Period,"January 1, 2025 - December 31, 2025"
Account Information,Header,Field Name,Field Value
Account Information,Data,Account,U00001234
Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,Proceeds,Comm/Fee
Trades,Data,Order,Stocks,USD,MO,"2025-03-10, 10:00:00",-10,60,600,-1
Fees,Header,Subtitle,Currency,Date,Description,Amount
Fees,Data,Other Fees,EUR,2025-03-05,Custodian Safekeeping Fee,-1
`

  it('rechaza el informe en inglés y dice cómo descargarlo', () => {
    expect(() => parseIbkrActivityStatement(ENGLISH)).toThrow(UnsupportedStatementLanguageError)
    expect(() => parseIbkrActivityStatement(ENGLISH)).toThrow(/Español/)
    try {
      parseIbkrActivityStatement(ENGLISH)
    } catch (err) {
      expect((err as UnsupportedStatementLanguageError).englishSections).toEqual([
        'Account Information',
        'Trades',
        'Fees',
      ])
    }
  })

  it('acepta el informe en español aunque alguna sección venga en inglés (intereses)', () => {
    const doc = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_INTEREST_EN_2025)
    expect(doc.events.some((e) => e.kind === 'interest')).toBe(true)
  })
})
