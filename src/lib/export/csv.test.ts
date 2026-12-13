import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_STATEMENT_WITH_FEES_2025,
  ACTIVITY_STATEMENT_WITH_INTEREST_2025,
  DIVIDEND_REPORT_BASIC_2025,
} from '../__fixtures__'
import { parseIbkrActivityStatement } from '../parser/ibkr/activity-statement'
import { parseIbkrDividendReport } from '../parser/ibkr/dividend-report'
import { computeGastosAdministracionDeposito } from '../rules/gastos'
import { computeIntereses } from '../rules/intereses'
import { applyRulesIrpf2025 } from '../rules/rules_IRPF_2025'
import { formatNumberCsv, toCsv } from './csv'
import {
  buildDividendsDetailCsv,
  buildGastosCsv,
  buildInteresesCsv,
  buildSummaryByCountryCsv,
} from './session-csv'

describe('toCsv', () => {
  it('genera cabecera y filas con separador ";" y BOM', () => {
    const csv = toCsv(
      [{ a: 1, b: 'hola' }],
      [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
      ],
    )
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv).toContain('A;B\r\n')
    expect(csv).toContain('1;hola\r\n')
  })

  it('entrecomilla valores con el separador', () => {
    const csv = toCsv(
      [{ a: 'uno; dos' }],
      [{ key: 'a', label: 'A' }],
    )
    expect(csv).toContain('"uno; dos"')
  })

  it('escapa comillas dobles duplicándolas', () => {
    const csv = toCsv(
      [{ a: 'con "comillas" dentro' }],
      [{ key: 'a', label: 'A' }],
    )
    expect(csv).toContain('"con ""comillas"" dentro"')
  })
})

describe('toCsv — inyección de fórmulas', () => {
  const cell = (value: unknown): string =>
    toCsv([{ a: value }], [{ key: 'a', label: 'A' }])
      .replace(/^\ufeff/, '')
      .split('\r\n')[1]

  it.each([
    ['=HYPERLINK("http://evil.example","ver")', `"'=HYPERLINK(""http://evil.example"",""ver"")"`],
    ['@SUM(1+1)', "'@SUM(1+1)"],
    ['+cmd|x', "'+cmd|x"],
    ['-1+1', "'-1+1"],
    ['\t=1+1', "'\t=1+1"],
  ])('neutraliza %j con un apóstrofo', (input, expected) => {
    expect(cell(input)).toBe(expected)
  })

  it.each(['-845,44', '-845.44', '+34', '-7', '0,00'])(
    'deja intacto el número %s para que siga siendo numérico',
    (input) => {
      expect(cell(input)).toBe(input)
    },
  )

  it('no toca textos normales ni símbolos con guion interior', () => {
    expect(cell('Enagás SA')).toBe('Enagás SA')
    expect(cell('BRK-B')).toBe('BRK-B')
    expect(cell('15,0 %')).toBe('15,0 %')
  })
})

describe('formatNumberCsv', () => {
  it('usa coma decimal y 2 decimales por defecto', () => {
    expect(formatNumberCsv(1234.5)).toBe('1234,50')
    expect(formatNumberCsv(0.1)).toBe('0,10')
  })

  it('respeta el número de decimales pedido', () => {
    expect(formatNumberCsv(1.23456, 4)).toBe('1,2346')
  })

  it('devuelve cadena vacía para valores no finitos', () => {
    expect(formatNumberCsv(Number.NaN)).toBe('')
    expect(formatNumberCsv(Number.POSITIVE_INFINITY)).toBe('')
  })
})

describe('buildSummaryByCountryCsv', () => {
  it('lista los países del fixture ordenados por bruto descendente', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const summary = applyRulesIrpf2025(doc)
    const csv = buildSummaryByCountryCsv(summary)

    const lines = csv.replace(/^\ufeff/, '').split('\r\n').filter(Boolean)
    expect(lines[0]).toContain('Código país;País;Nº dividendos')

    // BE aparece con "sin convenio"? No: tiene convenio 15%. US también.
    // Excluimos SG (es 100 % ROC).
    expect(csv).toContain('BE;')
    expect(csv).toContain('US;')
    expect(csv).not.toContain('SG;')

    // Orden esperado por bruto desc: BE (40) > US (14,40).
    const beIdx = lines.findIndex((l) => l.startsWith('BE;'))
    const usIdx = lines.findIndex((l) => l.startsWith('US;'))
    expect(beIdx).toBeLessThan(usIdx)
  })

  it('renderiza el excedente de BE con coma decimal', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const summary = applyRulesIrpf2025(doc)
    const csv = buildSummaryByCountryCsv(summary)
    // BE: excedente 6,00 €
    expect(csv).toMatch(/BE;.*;6,00\r\n/)
  })
})

describe('buildDividendsDetailCsv', () => {
  it('incluye una fila por DividendEvent del fixture', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const csv = buildDividendsDetailCsv(doc)
    const lines = csv.replace(/^\ufeff/, '').split('\r\n').filter(Boolean)

    // Cabecera + N dividendos. APLE cuenta como 2 (split ROC parcial).
    const dividendCount = doc.events.filter((e) => e.kind === 'dividend').length
    expect(lines.length).toBe(1 + dividendCount)
  })

  it('marca el subtipo return-of-capital para N2IU', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const csv = buildDividendsDetailCsv(doc)
    expect(csv).toMatch(/N2IU;[^;]*;[^;]*;SG;Singapur;return-of-capital;/)
  })

  it('incluye ISIN y nombre de ENG cuando están en el catálogo', () => {
    const doc = parseIbkrDividendReport(DIVIDEND_REPORT_BASIC_2025)
    const csv = buildDividendsDetailCsv(doc)
    // El fixture DividendReport no lleva catálogo, pero sí expone el Country
    // directamente. ISIN/nombre pueden venir vacíos — validamos que la fila
    // existe y que el símbolo ENG aparece.
    expect(csv).toContain(';ENG;')
  })
})

describe('buildGastosCsv', () => {
  const gastos = () =>
    computeGastosAdministracionDeposito(
      parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_FEES_2025),
      2025,
    ).gastos!

  const lines = (csv: string) => csv.replace(/^﻿/, '').split('\r\n').filter(Boolean)

  it('incluye una fila por comisión de custodia y de ADR del ejercicio', () => {
    const csv = buildGastosCsv(gastos())
    // Cabecera + 6 de custodia + 1 de ADR.
    expect(lines(csv)).toHaveLength(8)
    expect(lines(csv)[0]).toContain('Suma en casilla 0037')
  })

  it('deja vacío el importe en euros de las comisiones sin tipo de cambio', () => {
    const twd = lines(buildGastosCsv(gastos())).filter((l) => l.includes(';TWD;'))
    expect(twd).toHaveLength(3)
    for (const l of twd) {
      const cells = l.split(';')
      // Tipo de cambio e importe EUR vacíos; «sin tipo de cambio» = sí; no suma.
      expect(cells[9]).toBe('')
      expect(cells[10]).toBe('')
      expect(cells[11]).toBe('sí')
      expect(cells[12]).toBe('no')
    }
  })

  it('marca la comisión de ADR como posible gasto que no suma', () => {
    const adr = lines(buildGastosCsv(gastos())).find((l) => l.includes('Comisión ADR'))!
    expect(adr).toContain('consulta con un asesor')
    expect(adr.split(';')[12]).toBe('no')
  })

  it('neutraliza fórmulas en la descripción procedente del extracto', () => {
    const g = gastos()
    g.custodia.rows[0] = { ...g.custodia.rows[0], description: '=HYPERLINK("http://x")' }
    expect(buildGastosCsv(g)).toContain(`"'=HYPERLINK(""http://x"")"`)
  })
})

describe('buildInteresesCsv', () => {
  const intereses = () =>
    computeIntereses(parseIbkrActivityStatement(ACTIVITY_STATEMENT_WITH_INTEREST_2025), 2025)
      .intereses!
  const lines = (csv: string) => csv.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean)

  it('incluye una fila por interés cobrado del ejercicio', () => {
    const csv = lines(buildInteresesCsv(intereses()))
    // Cabecera + EUR + USD + CNH (el cargo y el abono de 2026 no salen).
    expect(csv).toHaveLength(4)
    expect(csv[0]).toContain('Suma en casilla 0027')
    expect(csv.some((l) => l.includes('Debit'))).toBe(false)
  })

  it('deja vacío el importe en euros del interés sin tipo de cambio', () => {
    const cnh = lines(buildInteresesCsv(intereses())).find((l) => l.includes(';CNH;'))!
    const cells = cnh.split(';')
    expect(cells[5]).toBe('')
    expect(cells[6]).toBe('')
    expect(cells[7]).toBe('no (sin tipo de cambio)')
    expect(cells[9]).toBe('3')
  })
})
