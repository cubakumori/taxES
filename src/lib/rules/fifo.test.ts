import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_STATEMENT_WITH_BUYS_2024,
  ACTIVITY_STATEMENT_WITH_SELLS_2025,
} from '../__fixtures__'
import { parseIbkrActivityStatement } from '../parser/ibkr/activity-statement'
import type {
  Instrument,
  Money,
  StatementDocument,
  TradeEvent,
} from '../parser/types'
import { computeFifoGains } from './fifo'

function parsePair() {
  const prior = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_BUYS_2024)
  const current = parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_SELLS_2025)
  return { prior, current }
}

describe('computeFifoGains — single year', () => {
  it('no emite filas si no hay ventas en el año', () => {
    const { prior } = parsePair()
    const res = computeFifoGains([prior], 2024)
    expect(res.summary.rows).toHaveLength(0)
    expect(res.summary.netoEur).toBe(0)
  })

  it('APLE: compra, venta con pérdida, y recompra en ventana → flag anti-elusión', () => {
    const { current } = parsePair()
    const res = computeFifoGains([current], 2025)
    const aple = res.summary.rows.find((r) => r.symbol === 'APLE')
    expect(aple).toBeDefined()
    // Compra 100 @ 15 + 1 comisión = 1501; venta 100 @ 13 − 1 comisión = 1299.
    expect(aple?.saleProceedsEur).toBeCloseTo(1299, 2)
    expect(aple?.acquisitionCostEur).toBeCloseTo(1501, 2)
    expect(aple?.gainLossEur).toBeCloseTo(-202, 2)
    expect(aple?.antiElusionFlag).toBe(true)
    expect(
      res.notices.some((n) => n.code === 'fifo-anti-elusion'),
    ).toBe(true)
  })

  it('UCB: venta sin compras previas → marca hasIncompleteBasis y emite warning', () => {
    const { current } = parsePair()
    const res = computeFifoGains([current], 2025)
    const ucb = res.summary.rows.find((r) => r.symbol === 'UCB')
    expect(ucb).toBeDefined()
    expect(ucb?.hasIncompleteBasis).toBe(true)
    expect(ucb?.acquisitionCostEur).toBe(0)
    expect(ucb?.saleProceedsEur).toBeCloseTo(799, 2)
    expect(
      res.notices.some((n) => n.code === 'fifo-incomplete-basis'),
    ).toBe(true)
  })
})

describe('computeFifoGains — multi-año (priorDocs)', () => {
  it('ENG: el sell de 80 en 2025 consume del lote 2024 (FIFO, no del 2025)', () => {
    const { prior, current } = parsePair()
    const res = computeFifoGains([prior, current], 2025)
    const eng = res.summary.rows.find((r) => r.symbol === 'ENG')
    expect(eng).toBeDefined()
    // Venta 80 × 15,00 = 1200, comisión 1,50 → proceeds 1198,50.
    expect(eng?.saleProceedsEur).toBeCloseTo(1198.5, 2)
    // FIFO: consume 80 del lote 2024-03-10 (100 @ 1002/100 = 10,02) →
    // coste 80 × 10,02 = 801,60.
    expect(eng?.acquisitionCostEur).toBeCloseTo(801.6, 2)
    expect(eng?.gainLossEur).toBeCloseTo(396.9, 2)
    expect(eng?.hasIncompleteBasis).toBe(false)
    expect(eng?.acquisitionFrom).toBe('2024-03-10')
  })

  it('MO: venta total 20 consume el lote 2024 completo (coste 801)', () => {
    const { prior, current } = parsePair()
    const res = computeFifoGains([prior, current], 2025)
    const mo = res.summary.rows.find((r) => r.symbol === 'MO')
    expect(mo).toBeDefined()
    expect(mo?.saleProceedsEur).toBeCloseTo(999, 2)
    expect(mo?.acquisitionCostEur).toBeCloseTo(801, 2)
    expect(mo?.gainLossEur).toBeCloseTo(198, 2)
    expect(mo?.hasIncompleteBasis).toBe(false)
  })

  it('cambiar el orden de los docs priorDocs no altera el resultado', () => {
    const { prior, current } = parsePair()
    const a = computeFifoGains([prior, current], 2025)
    const b = computeFifoGains([current, prior], 2025)
    expect(a.summary.netoEur).toBeCloseTo(b.summary.netoEur, 2)
    expect(a.summary.rows.length).toBe(b.summary.rows.length)
  })
})

describe('computeFifoGains — totales', () => {
  it('suma ganancias y pérdidas del ejercicio', () => {
    const { prior, current } = parsePair()
    const res = computeFifoGains([prior, current], 2025)
    // Ganancias: ENG 396,90 + MO 198,00 + UCB 799,00 (sin base) = 1393,90.
    // Pérdida: APLE 202,00.
    expect(res.summary.totalGananciasEur).toBeCloseTo(1393.9, 2)
    expect(res.summary.totalPerdidasEur).toBeCloseTo(202, 2)
    expect(res.summary.netoEur).toBeCloseTo(1191.9, 2)
  })

  it('incluye el aviso informativo de acciones corporativas fuera de alcance', () => {
    const { prior, current } = parsePair()
    const res = computeFifoGains([prior, current], 2025)
    expect(
      res.notices.some((n) => n.code === 'fifo-corporate-actions-oos'),
    ).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Escenarios sintéticos: documentos construidos a mano para controlar fechas,
// lotes y tipos de cambio sin depender del parser ni del histórico BCE.
// ---------------------------------------------------------------------------

const US: Instrument = {
  symbol: 'ACME',
  isin: 'US0000000001',
  name: 'ACME INC',
  assetClass: 'STK',
}
const ES: Instrument = {
  symbol: 'IBEX',
  isin: 'ES0000000001',
  name: 'IBEX SA',
  assetClass: 'STK',
}

const eur = (amount: number): Money => ({
  amount,
  currency: 'EUR',
  eur: amount,
  fxRate: 1,
  fxDate: '2025-01-01',
})

/** Importe en USD que el parser NO pudo convertir (sin tipo BCE). */
const usdUnresolved = (amount: number): Money => ({
  amount,
  currency: 'USD',
  eur: 0,
  fxRate: 0,
  fxDate: '2025-01-01',
})

let seq = 0
function trade(
  side: 'buy' | 'sell',
  instrument: Instrument,
  date: string,
  quantity: number,
  price: number,
  money: (amount: number) => Money = eur,
): TradeEvent {
  seq += 1
  return {
    id: `t${seq}`,
    kind: 'trade',
    date,
    instrument,
    side,
    quantity,
    pricePerUnit: money(price),
    gross: money(quantity * price),
    commission: money(0),
    net: money(quantity * price),
    provenance: { source: 'ibkr-csv', section: 'Operaciones', rowIndex: seq, raw: {} },
  }
}

function docOf(taxYear: number, events: TradeEvent[]): StatementDocument {
  return {
    accountInfo: {
      accountId: 'U…234',
      baseCurrency: 'EUR',
      periodFrom: `${taxYear}-01-01`,
      periodTo: `${taxYear}-12-31`,
      broker: 'IBKR',
    },
    taxYear,
    events,
    warnings: [],
    parsedAt: '2026-01-01T00:00:00.000Z',
    parserVersion: 'test',
  }
}

describe('computeFifoGains — regla anti-elusión', () => {
  it('detecta la recompra POSTERIOR a la venta aunque el lote vendido sea antiguo', () => {
    const res = computeFifoGains(
      [
        docOf(2023, [trade('buy', US, '2023-01-10', 100, 20)]),
        docOf(2025, [
          trade('sell', US, '2025-06-10', 100, 15),
          trade('buy', US, '2025-06-14', 100, 15),
        ]),
      ],
      2025,
    )
    expect(res.summary.rows).toHaveLength(1)
    expect(res.summary.rows[0].gainLossEur).toBeCloseTo(-500, 2)
    expect(res.summary.rows[0].antiElusionFlag).toBe(true)
    const notice = res.notices.find((n) => n.code === 'fifo-anti-elusion')
    expect(notice?.message).toMatch(/recompra/)
  })

  it('NO marca la venta íntegra de una posición con pérdida si no hay recompra', () => {
    const res = computeFifoGains(
      [
        docOf(2025, [
          trade('buy', US, '2025-03-01', 100, 20),
          trade('sell', US, '2025-06-01', 100, 15),
        ]),
      ],
      2025,
    )
    expect(res.summary.rows[0].gainLossEur).toBeCloseTo(-500, 2)
    expect(res.summary.rows[0].antiElusionFlag).toBe(false)
    expect(res.notices.some((n) => n.code === 'fifo-anti-elusion')).toBe(false)
  })

  it('marca la venta parcial con pérdida si quedan títulos comprados dentro de la ventana', () => {
    const res = computeFifoGains(
      [
        docOf(2025, [
          trade('buy', US, '2025-03-01', 100, 20),
          trade('sell', US, '2025-06-01', 40, 15),
        ]),
      ],
      2025,
    )
    expect(res.summary.rows[0].antiElusionFlag).toBe(true)
    const notice = res.notices.find((n) => n.code === 'fifo-anti-elusion')
    expect(notice?.message).toMatch(/siguen en cartera/)
  })

  it('marca la venta de un lote antiguo si hay otro lote reciente que sigue en cartera', () => {
    // FIFO consume el lote de 2023; el de mayo de 2025 queda vivo tras la venta.
    const res = computeFifoGains(
      [
        docOf(2023, [trade('buy', US, '2023-01-10', 100, 20)]),
        docOf(2025, [
          trade('buy', US, '2025-05-01', 50, 16),
          trade('sell', US, '2025-06-01', 100, 15),
        ]),
      ],
      2025,
    )
    expect(res.summary.rows[0].acquisitionFrom).toBe('2023-01-10')
    expect(res.summary.rows[0].antiElusionFlag).toBe(true)
  })

  it('NO marca la venta parcial de un lote antiguo sin compras en la ventana', () => {
    const res = computeFifoGains(
      [
        docOf(2023, [trade('buy', US, '2023-01-10', 100, 20)]),
        docOf(2025, [trade('sell', US, '2025-06-01', 40, 15)]),
      ],
      2025,
    )
    expect(res.summary.rows[0].gainLossEur).toBeLessThan(0)
    expect(res.summary.rows[0].antiElusionFlag).toBe(false)
  })

  it('NO marca una venta con ganancia aunque haya recompra', () => {
    const res = computeFifoGains(
      [
        docOf(2023, [trade('buy', US, '2023-01-10', 100, 10)]),
        docOf(2025, [
          trade('sell', US, '2025-06-10', 100, 15),
          trade('buy', US, '2025-06-14', 100, 15),
        ]),
      ],
      2025,
    )
    expect(res.summary.rows[0].gainLossEur).toBeGreaterThan(0)
    expect(res.summary.rows[0].antiElusionFlag).toBe(false)
  })

  it('valor español: la ventana es de 2 meses, no de 1 año', () => {
    const scenario = (rebuyDate: string) =>
      computeFifoGains(
        [
          docOf(2023, [trade('buy', ES, '2023-01-10', 100, 20)]),
          docOf(2025, [
            trade('sell', ES, '2025-06-10', 100, 15),
            trade('buy', ES, rebuyDate, 100, 15),
          ]),
        ],
        2025,
      ).summary.rows[0].antiElusionFlag

    expect(scenario('2025-07-20')).toBe(true) // dentro de los 2 meses
    expect(scenario('2025-08-10')).toBe(true) // límite exacto, incluido
    expect(scenario('2025-09-15')).toBe(false) // fuera
  })

  it('ve la recompra de enero en el extracto del ejercicio siguiente', () => {
    const y2023 = docOf(2023, [trade('buy', US, '2023-01-10', 100, 20)])
    const y2025 = docOf(2025, [trade('sell', US, '2025-12-20', 100, 15)])
    const y2026 = docOf(2026, [
      trade('buy', US, '2026-01-05', 100, 15),
      trade('sell', US, '2026-03-01', 100, 18),
    ])

    const without = computeFifoGains([y2023, y2025], 2025)
    expect(without.summary.rows[0].antiElusionFlag).toBe(false)

    const withLater = computeFifoGains([y2023, y2025, y2026], 2025)
    // Solo las ventas de 2025 generan fila; el extracto de 2026 no tributa aquí
    // ni cambia el coste de la venta de 2025.
    expect(withLater.summary.rows).toHaveLength(1)
    expect(withLater.summary.rows[0].saleDate).toBe('2025-12-20')
    expect(withLater.summary.rows[0].acquisitionCostEur).toBeCloseTo(2000, 2)
    expect(withLater.summary.rows[0].antiElusionFlag).toBe(true)
  })
})

describe('computeFifoGains — ventas sin tipo de cambio', () => {
  it('excluye de los totales la venta en divisa sin tipo BCE y emite un error', () => {
    const res = computeFifoGains(
      [
        docOf(2024, [
          trade('buy', US, '2024-02-01', 10, 100),
          trade('buy', ES, '2024-02-01', 10, 10),
        ]),
        docOf(2025, [
          trade('sell', US, '2025-06-15', 10, 120, usdUnresolved),
          trade('sell', ES, '2025-06-16', 10, 12),
        ]),
      ],
      2025,
    )
    const [us, es] = res.summary.rows
    expect(us.symbol).toBe('ACME')
    expect(us.hasMissingFx).toBe(true)
    // Antes salía una pérdida ficticia de −1000 € (venta a 0 € menos el coste).
    expect(us.gainLossEur).toBe(0)
    expect(us.antiElusionFlag).toBe(false)
    expect(es.hasMissingFx).toBe(false)

    expect(res.summary.rowsExcludedMissingFx).toBe(1)
    expect(res.summary.totalValorTransmisionEur).toBeCloseTo(120, 2)
    expect(res.summary.totalValorAdquisicionEur).toBeCloseTo(100, 2)
    expect(res.summary.totalGananciasEur).toBeCloseTo(20, 2)
    expect(res.summary.totalPerdidasEur).toBe(0)
    expect(res.summary.netoEur).toBeCloseTo(20, 2)

    const notice = res.notices.find((n) => n.code === 'fifo-fx-missing')
    expect(notice?.severity).toBe('error')
    expect(notice?.message).toContain('ACME (2025-06-15)')
  })

  it('marca la venta si la COMPRA que la respalda no tiene tipo de cambio', () => {
    const res = computeFifoGains(
      [
        docOf(2024, [trade('buy', US, '2024-02-01', 10, 100, usdUnresolved)]),
        docOf(2025, [trade('sell', US, '2025-06-15', 10, 120)]),
      ],
      2025,
    )
    // Antes: coste 0 € → ganancia inflada de 1200 €.
    expect(res.summary.rows[0].hasMissingFx).toBe(true)
    expect(res.summary.rowsExcludedMissingFx).toBe(1)
    expect(res.summary.totalGananciasEur).toBe(0)
  })

  it('sin ventas afectadas: contador a 0 y ningún error', () => {
    const { prior, current } = parsePair()
    const res = computeFifoGains([prior, current], 2025)
    expect(res.summary.rowsExcludedMissingFx).toBe(0)
    expect(res.summary.rows.every((r) => r.hasMissingFx === false)).toBe(true)
    expect(res.notices.some((n) => n.code === 'fifo-fx-missing')).toBe(false)
  })
})
