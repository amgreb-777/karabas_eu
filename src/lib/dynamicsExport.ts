/**
 * Експорт вкладки «Динаміка помісячно» в Excel і PDF:
 *  • місячний звіт — витрати, покази й кліки Meta по днях (або по місяцях року) з урахуванням фільтрів екрана;
 *  • тижневий звіт — «Тижні × тип бюджету» у валюті показу й гривнях.
 * Суми — у валюті показу (перемикач у шапці), вже перераховані за курсом НБУ на день витрат.
 * Верстка навмисно мінімалістична: без заливок, тонкі лінії, один акцентний колір, зрозумілі підписи.
 * Модуль вантажиться динамічно в момент експорту разом з exceljs / pdfmake.
 */
import { ARGB, BRAND, downloadPdf, nowLabel, saveBlob } from './exporters'
import { fmtDateTime } from './format'
import { currencySymbol, displayCurrency, xlMoneyFmt } from './money'

/* ─────────────────────────── Дані звітів ─────────────────────────── */

export interface MonthlyRow {
  /** «01.12» або «Січень» */
  label: string
  /** день тижня («пн») — лише для місяця */
  sub: string
  /** сьогоднішній день / поточний місяць — дані ще змінюються */
  partial: boolean
  /** null — день поза обраним періодом (є лише в періоді порівняння) */
  spend: number | null
  byAcc: number[]
  impressions: number
  clicks: number
  /** витрати того самого дня (місяця) в періоді порівняння */
  cmpSpend: number | null
}

export interface MonthlyReport {
  period: string
  periodName: string
  yearMode: boolean
  /** «усі разом» / «Кабінет 1 · Karabas» … */
  scope: string
  /** назви кабінетів для колонок з розбивкою; порожньо — без розбивки */
  accounts: string[]
  compare: { name: string; sameDays: boolean } | null
  rows: MonthlyRow[]
  forecast: { value: number; perDay: number; from: string; to: string; left: number } | null
  synced: string | null
  /** суми перераховано з валюти кабінетів у валюту показу за курсом НБУ */
  converted?: boolean
}

export interface WeeklyReport {
  month: string
  monthName: string
  /** «грудень» */
  nom: string
  /** Валюта показу (код ISO) */
  currency: string
  /** Середньозважений курс НБУ (₴ за 1 одиницю валюти показу) за місяць; null — суми вже в гривні */
  avgRate: number | null
  /** future — тиждень ще не почався */
  weeks: { n: number; range: string; note: string; split: boolean; future: boolean }[]
  rows: { label: string; cells: number[]; total: number }[]
  totals: number[]
  /** суми тижнів лише за дні обраного місяця */
  totalsIn: number[]
  monthTotal: number
  /** Те саме в гривні за курсом НБУ на день кожної витрати; null — суми вже в гривні */
  uah: { rows: { cells: number[]; total: number }[]; totals: number[]; totalsIn: number[]; monthTotal: number } | null
  notes: string[]
}

/* ─────────────────────────── Спільне ─────────────────────────── */

const NUM2 = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const NUM0 = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 })
/** Символ валюти показу для тексту звітів (гривня — «грн»: шрифт PDF не має знака ₴). */
const sym = (code = displayCurrency()) => (code === 'UAH' ? 'грн' : currencySymbol(code))
const cur = (text: string, code = displayCurrency()) => (code === 'USD' ? `$${text}` : `${text} ${sym(code)}`)
const usd = (n: number) => cur(NUM2.format(n))
const usd0 = (n: number) => cur(NUM0.format(Math.round(n)))
/** Підпис колонки «…, $» у валюті показу. */
const unitH = (h: string) => `${h}, ${sym()}`
const int = (n: number) => NUM0.format(n)
const pctTxt = (n: number) => `${n.toFixed(2).replace('.', ',')}%`
const ctr = (clicks: number, impr: number) => (impr ? clicks / impr : null)
const cpm = (spend: number, impr: number) => (impr ? (spend / impr) * 1000 : null)
const cpc = (spend: number, clicks: number) => (clicks ? spend / clicks : null)
const change = (a: number, b: number) => (b ? (a - b) / b : null)
const changeTxt = (a: number, b: number) => {
  const c = change(a, b)
  return c === null ? '—' : `${c >= 0 ? '+' : '−'}${Math.abs(Math.round(c * 100))}%`
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

async function newWorkbook() {
  const mod = await import('exceljs')
  const ExcelJS = (mod as unknown as { default?: typeof mod }).default ?? mod
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Карабас · Запуски РК'
  wb.created = new Date()
  return wb
}
type Workbook = Awaited<ReturnType<typeof newWorkbook>>
type Sheet = ReturnType<Workbook['addWorksheet']>

const xfont = (o: Partial<{ size: number; bold: boolean; color: string; italic: boolean }> = {}) =>
  ({ name: 'Calibri', size: o.size ?? 10, bold: o.bold, italic: o.italic, color: { argb: ARGB(o.color ?? BRAND.text) } })
const hair = { style: 'thin' as const, color: { argb: ARGB(BRAND.hair) } }
const strong = { style: 'medium' as const, color: { argb: ARGB(BRAND.ink) } }

/** Шапка аркуша: назва звіту, період, фільтри, службовий рядок. Повертає перший вільний рядок. */
function xHead(ws: Sheet, title: string, period: string, lines: string[], lastCol: number) {
  ws.getCell(1, 1).value = title
  ws.getCell(1, 1).font = xfont({ size: 9, bold: true, color: BRAND.accent })
  ws.getCell(2, 1).value = period
  ws.getCell(2, 1).font = xfont({ size: 18, bold: true, color: BRAND.ink })
  ws.getRow(2).height = 26
  let r = 3
  for (const l of lines) {
    ws.getCell(r, 1).value = l
    ws.getCell(r, 1).font = xfont({ size: 9.5, color: r === 3 ? BRAND.text : BRAND.muted })
    r++
  }
  for (let c = 1; c <= lastCol; c++) ws.getCell(r - 1, c).border = { bottom: { style: 'thin', color: { argb: ARGB(BRAND.accent) } } }
  return r + 1
}

/** Ряд підсумкових плиток: підпис дрібно, значення великим, пояснення сірим. Кожна плитка — дві об'єднані колонки. */
function xKpis(ws: Sheet, row: number, items: { label: string; value: number | string | null; fmt?: string; sub?: string }[], cols: number[]) {
  items.forEach((k, i) => {
    const c = cols[i]
    for (let r = row; r <= row + 2; r++) ws.mergeCells(r, c, r, c + 1)
    const l = ws.getCell(row, c)
    l.value = k.label.toUpperCase()
    l.font = xfont({ size: 8, bold: true, color: BRAND.muted })
    const v = ws.getCell(row + 1, c)
    v.value = k.value ?? '—'
    v.font = xfont({ size: 15, bold: true, color: BRAND.ink })
    v.alignment = { horizontal: 'left' }
    if (k.fmt && typeof k.value === 'number') v.numFmt = k.fmt
    if (k.sub) {
      const s = ws.getCell(row + 2, c)
      s.value = k.sub
      s.font = xfont({ size: 8.5, color: BRAND.muted })
      s.alignment = { wrapText: true, vertical: 'top' }
    }
  })
  ws.getRow(row + 1).height = 22
  if (items.some(k => k.sub && k.sub.length > 22)) ws.getRow(row + 2).height = 24
  return row + 4
}

function xTableHead(ws: Sheet, row: number, heads: { h: string; num?: boolean }[]) {
  const r = ws.getRow(row)
  r.height = 30
  heads.forEach((c, i) => {
    const cell = r.getCell(i + 1)
    cell.value = c.h
    cell.font = xfont({ size: 9, bold: true, color: BRAND.muted })
    cell.alignment = { vertical: 'bottom', horizontal: c.num ? 'right' : 'left', wrapText: true }
    cell.border = { bottom: strong }
  })
}

function xNotes(ws: Sheet, row: number, notes: string[], lastCol: number) {
  // Скільки символів дрібного шрифту вміщається в рядок на всю ширину таблиці
  let width = 0
  for (let c = 1; c <= lastCol; c++) width += ws.getColumn(c).width ?? 9
  const perLine = Math.max(40, Math.floor(width * 1.15))
  notes.forEach((n, i) => {
    ws.mergeCells(row + i, 1, row + i, lastCol)
    const c = ws.getCell(row + i, 1)
    c.value = n
    c.font = xfont({ size: 9, color: BRAND.muted })
    c.alignment = { wrapText: true, vertical: 'top' }
    ws.getRow(row + i).height = Math.max(15, Math.ceil(n.length / perLine) * 13)
  })
}

const pageSetup = (landscape: boolean) => ({
  orientation: landscape ? 'landscape' as const : 'portrait' as const,
  paperSize: 9,
  fitToPage: true,
  fitToWidth: 1,
  fitToHeight: 0,
  margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
})

/* ─────────────────────────── PDF: спільне ─────────────────────────── */

type Node = Record<string, unknown> | null
const pdfHead = (title: string, period: string, lines: string[], width: number): Node[] => [
  { text: title.toUpperCase(), fontSize: 7, bold: true, color: BRAND.accent, characterSpacing: 1.2 },
  { text: period, fontSize: 20, bold: true, color: BRAND.ink, margin: [0, 3, 0, 4] },
  ...lines.map((l, i) => ({ text: l, fontSize: i === 0 ? 8.5 : 7.5, color: i === 0 ? BRAND.text : BRAND.muted, margin: [0, 1, 0, 0] })),
  { canvas: [{ type: 'line', x1: 0, y1: 0, x2: width, y2: 0, lineWidth: 0.8, lineColor: BRAND.accent }], margin: [0, 10, 0, 14] },
]

const pdfKpis = (items: { label: string; value: string; sub?: string }[]): Node => ({
  margin: [0, 0, 0, 16],
  table: {
    widths: items.map(() => '*'),
    body: [items.map(k => ({
      stack: [
        { text: k.label.toUpperCase(), fontSize: 6.5, bold: true, color: BRAND.muted, characterSpacing: 0.8 },
        { text: k.value, fontSize: items.length > 5 ? 12.5 : 15, bold: true, color: BRAND.ink, margin: [0, 3, 0, 0] },
        { text: k.sub ?? ' ', fontSize: 7, color: BRAND.muted, margin: [0, 1, 0, 0] },
      ],
    }))],
  },
  layout: {
    hLineWidth: () => 0,
    vLineWidth: (i: number, node: { table: { widths: unknown[] } }) => (i === 0 || i === node.table.widths.length ? 0 : 0.5),
    vLineColor: () => BRAND.hair,
    paddingLeft: (i: number) => (i === 0 ? 0 : 10),
    paddingRight: () => 6,
    paddingTop: () => 0,
    paddingBottom: () => 0,
  },
})

const th = (text: string, right = false) =>
  ({ text: text.toUpperCase(), fontSize: 6.3, bold: true, color: BRAND.muted, characterSpacing: 0.5, alignment: right ? 'right' : 'left', margin: [0, 0, 0, 3] })

/** Таблиця з тонкими лініями: жирна під заголовком і над підсумком. */
const pdfTable = (widths: unknown[], body: unknown[][], totalRows = 1): Node => ({
  table: { headerRows: 1, dontBreakRows: true, widths, body },
  layout: {
    hLineWidth: (i: number, node: { table: { body: unknown[] } }) => {
      const n = node.table.body.length
      if (i === 0 || i === n) return 0
      return i === 1 || i === n - totalRows ? 0.9 : 0.35
    },
    hLineColor: (i: number) => (i === 1 ? BRAND.ink : BRAND.hair),
    vLineWidth: () => 0,
    paddingLeft: (i: number) => (i === 0 ? 0 : 5),
    paddingRight: (i: number, node: { table: { widths: unknown[] } }) => (i === node.table.widths.length - 1 ? 0 : 5),
    paddingTop: () => 2.7,
    paddingBottom: () => 2.7,
  },
})

const pdfDoc = (title: string, landscape: boolean, content: Node[]) => ({
  pageSize: 'A4',
  pageOrientation: landscape ? 'landscape' : 'portrait',
  pageMargins: [34, 34, 34, 38],
  info: { title, author: 'Карабас · Запуски РК', creator: 'Карабас · Запуски РК' },
  defaultStyle: { font: 'Roboto', fontSize: 8, color: BRAND.text, lineHeight: 1.15 },
  footer: (page: number, pages: number) => ({
    margin: [34, 10, 34, 0],
    columns: [
      { text: [{ text: 'Карабас', bold: true, color: BRAND.accent }, { text: `  ·  ${title}  ·  сформовано ${nowLabel()}`, color: BRAND.muted }], fontSize: 6.5 },
      { text: `${page} / ${pages}`, alignment: 'right', fontSize: 6.5, color: BRAND.muted },
    ],
  }),
  content: content.filter(Boolean),
})
const pageWidth = (landscape: boolean) => (landscape ? 841.89 : 595.28) - 68

const pdfNotes = (notes: string[]): Node => (notes.length
  ? { margin: [0, 12, 0, 0], stack: notes.map(n => ({ text: n, fontSize: 7, color: BRAND.muted, margin: [0, 0, 0, 3] })) }
  : null)

/* ─────────────────────────── Місячний звіт ─────────────────────────── */

function monthlyTotals(r: MonthlyReport) {
  const main = r.rows.filter(x => x.spend !== null)
  const spend = main.reduce((s, x) => s + (x.spend ?? 0), 0)
  const impressions = main.reduce((s, x) => s + x.impressions, 0)
  const clicks = main.reduce((s, x) => s + x.clicks, 0)
  const byAcc = r.accounts.map((_, i) => main.reduce((s, x) => s + (x.byAcc[i] ?? 0), 0))
  const cmpSpend = r.rows.reduce((s, x) => s + (x.cmpSpend ?? 0), 0)
  const partial = r.rows.find(x => x.partial && x.spend !== null)
  return { spend, impressions, clicks, byAcc, cmpSpend, partial }
}

function monthlyLines(r: MonthlyReport) {
  return [
    [`Кабінети: ${r.scope}`, r.compare ? `порівняння з: ${r.compare.name.toLowerCase()}${r.compare.sameDays ? ' (ті самі дні)' : ''}` : 'без порівняння'].join('   ·   '),
    [`Сформовано ${nowLabel()}`, r.synced ? `дані Meta оновлено ${fmtDateTime(r.synced)}` : null].filter(Boolean).join('   ·   '),
  ]
}

function monthlyNotes(r: MonthlyReport, t: ReturnType<typeof monthlyTotals>) {
  const n: string[] = []
  if (t.partial) n.push(`${r.yearMode ? 'Поточний місяць' : 'Сьогоднішній день'} (${t.partial.label}) ще неповний — Meta оновлює дані протягом дня.`)
  if (r.forecast) {
    n.push(`Прогноз: фактичні витрати + середні ${usd0(r.forecast.perDay)} на добу за останній повний тиждень (${r.forecast.from}–${r.forecast.to}) × ${r.forecast.left} дн., що лишились.`)
  }
  if (r.compare?.sameDays) n.push(`Порівняння — за ті самі дні періоду, бо ${r.periodName.toLowerCase()} ще триває.`)
  n.push(`CTR — кліки за посиланням / покази. CPM — витрати на 1000 показів. CPC — витрати на один клік. Суми — ${curIn(displayCurrency())}${r.converted ? ', перераховані за курсом НБУ на день витрат' : ', як у кабінетах Meta'}.`)
  return n
}

const fileBase = (r: MonthlyReport) => `dynamika-meta-${r.period}`

export async function exportMonthlyXlsx(r: MonthlyReport, file = `${fileBase(r)}.xlsx`) {
  const wb = await newWorkbook()
  const t = monthlyTotals(r)
  const acc = r.accounts.length > 1 ? r.accounts : []
  const heads: { h: string; w: number; num?: boolean }[] = [
    { h: r.yearMode ? 'Місяць' : 'Дата', w: 12 },
    ...(r.yearMode ? [] : [{ h: 'День', w: 6 }]),
    { h: unitH('Витрати'), w: 13, num: true },
    ...acc.map(a => ({ h: unitH(a), w: 15, num: true })),
    { h: 'Покази', w: 12, num: true },
    { h: 'Кліки', w: 9, num: true },
    { h: 'CTR', w: 8, num: true },
    { h: unitH('CPM'), w: 9, num: true },
    { h: unitH('CPC'), w: 9, num: true },
    ...(r.compare ? [{ h: unitH(r.compare.name), w: 15, num: true }, { h: 'Зміна', w: 9, num: true }] : []),
  ]
  const last = heads.length
  const ws = wb.addWorksheet(r.yearMode ? 'По місяцях' : 'По днях', {
    views: [{ showGridLines: false }],
    pageSetup: pageSetup(last > 10),
    headerFooter: { oddFooter: '&L&8Карабас · Динаміка витрат Meta&R&8стор. &P з &N' },
  })
  ws.columns = heads.map(h => ({ width: h.w }))
  let row = xHead(ws, 'Динаміка витрат Meta', r.periodName, monthlyLines(r), last)

  const kpis = [
    { label: 'Витрачено', value: Math.round(t.spend * 100) / 100, fmt: xlMoneyFmt('#,##0.00'), sub: r.compare ? `${r.compare.name}: ${usd0(t.cmpSpend)} · ${changeTxt(t.spend, t.cmpSpend)}` : undefined },
    ...(r.forecast ? [{ label: 'Прогноз на кінець', value: Math.round(r.forecast.value), fmt: displayCurrency() === 'USD' ? '"≈ $"#,##0' : '"≈ "' + xlMoneyFmt('#,##0'), sub: `${usd0(r.forecast.perDay)} на добу` }] : []),
    { label: 'Покази', value: t.impressions, fmt: '#,##0' },
    { label: 'Кліки', value: t.clicks, fmt: '#,##0', sub: 'за посиланням' },
    { label: 'CTR', value: ctr(t.clicks, t.impressions), fmt: '0.00%' },
    { label: 'CPM', value: cpm(t.spend, t.impressions), fmt: xlMoneyFmt('#,##0.00'), sub: 'за 1000 показів' },
    { label: 'CPC', value: cpc(t.spend, t.clicks), fmt: xlMoneyFmt('#,##0.000'), sub: 'за клік' },
  ]
  // Плитки розставляємо через колонку; якщо колонок мало — у два ряди
  const perRow = Math.max(1, Math.floor(last / 2))
  for (let i = 0; i < kpis.length; i += perRow) row = xKpis(ws, row, kpis.slice(i, i + perRow), kpis.map((_, j) => 1 + j * 2))

  const HEAD = row
  xTableHead(ws, HEAD, heads)
  ws.views = [{ state: 'frozen', ySplit: HEAD, showGridLines: false }]
  r.rows.forEach((x, i) => {
    const out = x.spend === null
    const vals: (number | string | null)[] = [
      x.label,
      ...(r.yearMode ? [] : [x.sub]),
      x.spend,
      ...acc.map((_, j) => (out ? null : x.byAcc[j] ?? 0)),
      out ? null : x.impressions,
      out ? null : x.clicks,
      out ? null : ctr(x.clicks, x.impressions),
      out ? null : cpm(x.spend ?? 0, x.impressions),
      out ? null : cpc(x.spend ?? 0, x.clicks),
      ...(r.compare ? [x.cmpSpend, out || x.cmpSpend === null ? null : change(x.spend ?? 0, x.cmpSpend)] : []),
    ]
    const rr = ws.getRow(HEAD + 1 + i)
    vals.forEach((v, j) => {
      const cell = rr.getCell(j + 1)
      cell.value = v
      const h = heads[j].h
      cell.numFmt = h === 'CTR' || h === 'Зміна' ? (h === 'Зміна' ? '+0%;-0%;0%' : '0.00%') : h === 'Покази' || h === 'Кліки' ? '#,##0' : h === unitH('CPC') ? xlMoneyFmt('#,##0.000') : h.endsWith(`, ${sym()}`) ? xlMoneyFmt('#,##0.00') : 'General'
      cell.font = xfont({ color: x.partial || out ? BRAND.muted : BRAND.text, italic: x.partial, bold: j === 0 && !out })
      cell.alignment = { horizontal: heads[j].num ? 'right' : 'left' }
      cell.border = { bottom: hair }
    })
    if (x.partial) rr.getCell(last + 1).value = 'неповний'
    if (x.partial) rr.getCell(last + 1).font = xfont({ size: 8.5, italic: true, color: BRAND.muted })
  })

  // Підсумок
  const tr = ws.getRow(HEAD + r.rows.length + 1)
  tr.height = 20
  const tvals: (number | string | null)[] = [
    'Разом',
    ...(r.yearMode ? [] : ['']),
    t.spend,
    ...t.byAcc.slice(0, acc.length),
    t.impressions,
    t.clicks,
    ctr(t.clicks, t.impressions),
    cpm(t.spend, t.impressions),
    cpc(t.spend, t.clicks),
    ...(r.compare ? [t.cmpSpend, change(t.spend, t.cmpSpend)] : []),
  ]
  tvals.forEach((v, j) => {
    const cell = tr.getCell(j + 1)
    cell.value = v
    cell.numFmt = ws.getRow(HEAD + 1).getCell(j + 1).numFmt
    cell.font = xfont({ bold: true, color: BRAND.ink })
    cell.alignment = { horizontal: heads[j].num ? 'right' : 'left', vertical: 'middle' }
    cell.border = { top: strong }
  })
  xNotes(ws, HEAD + r.rows.length + 3, monthlyNotes(r, t), last)
  ws.pageSetup.printTitlesRow = `${HEAD}:${HEAD}`

  const buf = await wb.xlsx.writeBuffer()
  saveBlob(new Blob([buf], { type: XLSX_MIME }), file)
}

export async function exportMonthlyPdf(r: MonthlyReport, file = `${fileBase(r)}.pdf`) {
  const t = monthlyTotals(r)
  const acc = r.accounts.length > 1 ? r.accounts : []
  const cols = 7 + acc.length + (r.compare ? 2 : 0) + (r.yearMode ? 0 : 1)
  const landscape = cols > 10
  const W = pageWidth(landscape)

  const head = [
    th(r.yearMode ? 'Місяць' : 'Дата'),
    th('Витрати', true),
    ...acc.map(a => th(a, true)),
    th('Покази', true), th('Кліки', true), th('CTR', true), th('CPM', true), th('CPC', true),
    ...(r.compare ? [th(r.compare.name, true), th('Зміна', true)] : []),
  ]
  const body: unknown[][] = [head]
  for (const x of r.rows) {
    const out = x.spend === null
    const color = x.partial || out ? BRAND.muted : BRAND.text
    const n = (text: string, o: Record<string, unknown> = {}) => ({ text, alignment: 'right', color, ...o })
    const ch = !out && x.cmpSpend !== null ? change(x.spend ?? 0, x.cmpSpend) : null
    body.push([
      { text: [{ text: x.label, bold: !out, color }, r.yearMode ? '' : { text: `  ${x.sub}`, color: BRAND.muted, fontSize: 7 }, x.partial ? { text: '  неповн.', color: BRAND.muted, italics: true, fontSize: 6.5 } : ''] },
      n(out ? '' : usd(x.spend ?? 0), { bold: !out && !x.partial }),
      ...acc.map((_, j) => n(out ? '' : usd(x.byAcc[j] ?? 0))),
      n(out ? '' : int(x.impressions)),
      n(out ? '' : int(x.clicks)),
      n(out ? '' : (ctr(x.clicks, x.impressions) !== null ? pctTxt(ctr(x.clicks, x.impressions)! * 100) : '—')),
      n(out ? '' : (cpm(x.spend ?? 0, x.impressions) !== null ? usd(cpm(x.spend ?? 0, x.impressions)!) : '—')),
      n(out ? '' : (cpc(x.spend ?? 0, x.clicks) !== null ? `$${cpc(x.spend ?? 0, x.clicks)!.toFixed(3).replace('.', ',')}` : '—')),
      ...(r.compare ? [
        n(x.cmpSpend !== null ? usd(x.cmpSpend) : '', { color: BRAND.muted }),
        n(ch === null ? '' : `${ch >= 0 ? '+' : '−'}${Math.abs(Math.round(ch * 100))}%`),
      ] : []),
    ])
  }
  const tb = (text: string) => ({ text, bold: true, alignment: 'right', color: BRAND.ink })
  body.push([
    { text: 'Разом', bold: true, color: BRAND.ink },
    tb(usd(t.spend)),
    ...t.byAcc.slice(0, acc.length).map(v => tb(usd(v))),
    tb(int(t.impressions)), tb(int(t.clicks)),
    tb(ctr(t.clicks, t.impressions) !== null ? pctTxt(ctr(t.clicks, t.impressions)! * 100) : '—'),
    tb(cpm(t.spend, t.impressions) !== null ? usd(cpm(t.spend, t.impressions)!) : '—'),
    tb(cpc(t.spend, t.clicks) !== null ? `$${cpc(t.spend, t.clicks)!.toFixed(3).replace('.', ',')}` : '—'),
    ...(r.compare ? [tb(usd(t.cmpSpend)), tb(changeTxt(t.spend, t.cmpSpend))] : []),
  ])

  const widths = [r.yearMode ? 70 : 62, '*', ...acc.map(() => '*'), '*', 44, 40, 44, 40, ...(r.compare ? ['*', 36] : [])]
  const kpis = [
    { label: 'Витрачено', value: usd(t.spend), sub: r.compare ? `${r.compare.name}: ${usd0(t.cmpSpend)} · ${changeTxt(t.spend, t.cmpSpend)}` : `кабінети: ${r.scope}` },
    ...(r.forecast ? [{ label: 'Прогноз на кінець', value: `≈ ${usd0(r.forecast.value)}`, sub: `${usd0(r.forecast.perDay)} на добу` }] : []),
    { label: 'Покази', value: int(t.impressions) },
    { label: 'Кліки', value: int(t.clicks), sub: 'за посиланням' },
    { label: 'CTR', value: ctr(t.clicks, t.impressions) !== null ? pctTxt(ctr(t.clicks, t.impressions)! * 100) : '—', sub: 'кліки / покази' },
    { label: 'CPM', value: cpm(t.spend, t.impressions) !== null ? usd(cpm(t.spend, t.impressions)!) : '—', sub: 'за 1000 показів' },
    { label: 'CPC', value: cpc(t.spend, t.clicks) !== null ? `$${cpc(t.spend, t.clicks)!.toFixed(3).replace('.', ',')}` : '—', sub: 'за клік' },
  ]
  const doc = pdfDoc('Динаміка витрат Meta', landscape, [
    ...pdfHead('Динаміка витрат Meta', r.periodName, monthlyLines(r), W),
    pdfKpis(kpis),
    pdfTable(widths, body),
    pdfNotes(monthlyNotes(r, t)),
  ])
  await downloadPdf(doc, file)
}

/* ─────────────────────────── Тижневий звіт ─────────────────────────── */

function weeklyLines(r: WeeklyReport, uah = '₴') {
  return [
    `Витрати Meta по календарних тижнях пн–нд за типом бюджету   ·   ${r.avgRate ? `курс НБУ на день витрат, у середньому ${NUM2.format(r.avgRate)} ${uah}/${sym(r.currency)}` : 'у гривнях за курсом НБУ на день витрат'}`,
    `Сформовано ${nowLabel()}`,
  ]
}
const anySplit = (r: WeeklyReport) => r.weeks.some(w => w.split)
type WeekSet = { rows: { cells: number[]; total: number }[]; totals: number[]; totalsIn: number[]; monthTotal: number }
/** «У доларах» / «У гривнях» / «У PLN» — заголовок таблиці. */
const curTitle = (code: string) => (code === 'USD' ? 'У доларах' : code === 'UAH' ? 'У гривнях' : code === 'EUR' ? 'У євро' : `У ${code}`)
/** «у доларах» / «у гривнях» / «у PLN» — для приміток. */
const curIn = (code: string) => curTitle(code).replace(/^У/, 'у')

export async function exportWeeklyXlsx(r: WeeklyReport, file = `tyzhni-biudzhet-${r.month}.xlsx`) {
  const wb = await newWorkbook()
  const last = r.weeks.length + 2
  const ws = wb.addWorksheet('Тижні × тип бюджету', {
    views: [{ showGridLines: false }],
    pageSetup: pageSetup(r.weeks.length > 4),
    headerFooter: { oddFooter: '&L&8Карабас · Тижні × тип бюджету&R&8стор. &P з &N' },
  })
  ws.columns = [{ width: 24 }, ...r.weeks.map(() => ({ width: 15 })), { width: 17 }]
  let row = xHead(ws, 'Тижні × тип бюджету', r.monthName, weeklyLines(r), last)
  row = xKpis(ws, row, [
    { label: `Разом за ${r.nom}`, value: Math.round(r.monthTotal * 100) / 100, fmt: xlMoneyFmt('#,##0.00', r.currency) },
    ...(r.uah ? [{ label: 'У гривні', value: Math.round(r.uah.monthTotal * 100) / 100, fmt: '#,##0.00" ₴"', sub: 'за курсом НБУ на день витрат' }] : []),
  ], [1, 3])

  const block = (title: string, d: WeekSet, fmt: string) => {
    ws.getCell(row, 1).value = title
    ws.getCell(row, 1).font = xfont({ size: 11, bold: true, color: BRAND.ink })
    row++
    xTableHead(ws, row, [
      { h: 'Тип бюджету' },
      ...r.weeks.map(w => ({ h: `${w.n}-й тиждень\n${w.range}${w.note ? `\n${w.note}` : ''}`, num: true })),
      { h: `Разом\nлише ${r.nom}`, num: true },
    ])
    ws.getRow(row).height = r.weeks.some(w => w.note) ? 46 : 32
    row++
    const line = (label: string, vals: number[], total: number | null, style: 'row' | 'total' | 'sub') => {
      const rr = ws.getRow(row++)
      rr.getCell(1).value = label
      ;[...vals, total].forEach((v, i) => {
        const c = rr.getCell(i + 2)
        const future = i < r.weeks.length && r.weeks[i].future
        c.value = v === null || future ? null : Math.round(v * 100) / 100
        c.numFmt = fmt
        c.alignment = { horizontal: 'right' }
      })
      for (let c = 1; c <= last; c++) {
        const cell = rr.getCell(c)
        cell.font = xfont({ bold: style === 'total' || (style === 'row' && c === last), color: style === 'sub' ? BRAND.muted : style === 'total' ? BRAND.ink : BRAND.text, italic: style === 'sub' })
        cell.border = style === 'total' ? { top: strong } : style === 'row' ? { bottom: hair } : {}
      }
    }
    r.rows.forEach((x, i) => line(x.label, d.rows[i].cells, d.rows[i].total, 'row'))
    line('Загальний підсумок', d.totals, d.monthTotal, 'total')
    if (anySplit(r)) line(`з них дні: ${r.nom}`, d.totalsIn, d.monthTotal, 'sub')
    row += 2
  }
  block(`${curTitle(r.currency)}, ${currencySymbol(r.currency)}`, r, '#,##0.00')
  if (r.uah) block('У гривнях, ₴ · за курсом НБУ на день кожної витрати', r.uah, '#,##0.00')
  xNotes(ws, row, r.notes, last)

  const buf = await wb.xlsx.writeBuffer()
  saveBlob(new Blob([buf], { type: XLSX_MIME }), file)
}

export async function exportWeeklyPdf(r: WeeklyReport, file = `tyzhni-biudzhet-${r.month}.pdf`) {
  const landscape = r.weeks.length > 5
  const W = pageWidth(landscape)
  const table = (d: WeekSet, unit: string) => {
    const f = (n: number) => NUM2.format(n)
    const head = [
      th('Тип бюджету'),
      ...r.weeks.map(w => ({ stack: [th(`${w.n}-й тиждень`, true), { text: w.range, fontSize: 7, color: BRAND.text, alignment: 'right' }, { text: w.note || ' ', fontSize: 6, italics: true, color: BRAND.muted, alignment: 'right' }] })),
      { stack: [th('Разом', true), { text: `лише ${r.nom}`, fontSize: 7, color: BRAND.text, alignment: 'right' }, { text: unit, fontSize: 6, color: BRAND.muted, alignment: 'right' }] },
    ]
    const body: unknown[][] = [head]
    r.rows.forEach((x, i) => {
      body.push([
        { text: x.label },
        ...d.rows[i].cells.map(v => ({ text: v ? f(v) : '—', alignment: 'right', color: v ? BRAND.text : BRAND.muted })),
        { text: f(d.rows[i].total), alignment: 'right', bold: true, color: BRAND.ink },
      ])
    })
    const totalRows = anySplit(r) ? 2 : 1
    body.push([
      { text: 'Загальний підсумок', bold: true, color: BRAND.ink },
      ...d.totals.map((v, i) => (r.weeks[i].future ? { text: '—', alignment: 'right', color: BRAND.muted } : { text: f(v), alignment: 'right', bold: true, color: BRAND.ink })),
      { text: f(d.monthTotal), alignment: 'right', bold: true, color: BRAND.ink },
    ])
    if (totalRows === 2) {
      body.push([
        { text: `з них дні: ${r.nom}`, italics: true, color: BRAND.muted },
        ...d.totalsIn.map((v, i) => ({ text: r.weeks[i].future ? '—' : f(v), alignment: 'right', italics: true, color: BRAND.muted })),
        { text: f(d.monthTotal), alignment: 'right', italics: true, color: BRAND.muted },
      ])
    }
    return pdfTable([landscape ? 130 : 104, ...r.weeks.map(() => '*'), landscape ? 80 : 66], body, totalRows)
  }
  const doc = pdfDoc('Тижні × тип бюджету', landscape, [
    ...pdfHead('Тижні × тип бюджету', r.monthName, weeklyLines(r, 'грн'), W),
    pdfKpis([
      { label: `Разом за ${r.nom}`, value: cur(NUM2.format(r.monthTotal), r.currency), sub: 'лише дні місяця' },
      ...(r.uah ? [{ label: 'У гривні', value: `${NUM2.format(r.uah.monthTotal)} грн`, sub: 'за курсом НБУ на день витрат' }] : []),
    ]),
    { text: `${curTitle(r.currency)}, ${sym(r.currency)}`, fontSize: 10, bold: true, color: BRAND.ink, margin: [0, 0, 0, 6] },
    table(r, r.currency),
    ...(r.uah ? [
      { text: 'У гривнях · за курсом НБУ на день кожної витрати', fontSize: 10, bold: true, color: BRAND.ink, margin: [0, 18, 0, 6] },
      table(r.uah, 'UAH'),
    ] : []),
    pdfNotes(r.notes.map(n => n.replace(/₴/g, 'грн'))),
  ])
  await downloadPdf(doc, file)
}
