import { useRef, type ReactNode } from 'react'
import type { CeaResult } from '../engine/cea'
import type { PSASummary } from '../engine/psa'
import { downloadBlob, svgToPng } from '../export'

const palette = ['#206CEF', '#1F2AF0', '#581FF0', '#1FADF0', '#3d5a80', '#6F9EF0', '#0f6e8c', '#8a4b2f']
const inkGreen = '#206CEF'
const inkBlue = '#1F2AF0'
const inkGold = '#581FF0'

export function strategyColor(index: number): string {
  return palette[index % palette.length]
}

export function ChartFrame({
  title,
  filename,
  note,
  children,
}: {
  title: string
  filename: string
  note?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const save = (kind: 'svg' | 'png') => {
    const svg = ref.current?.querySelector('svg')
    if (!(svg instanceof SVGSVGElement)) return
    if (kind === 'svg') {
      const clone = svg.cloneNode(true) as SVGSVGElement
      if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
      downloadBlob(`${filename}.svg`, new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }))
      return
    }
    void svgToPng(svg, 2).then((blob) => downloadBlob(`${filename}.png`, blob))
  }
  return (
    <section className="chart-card">
      <div className="chart-head">
        <h3>{title}</h3>
        <div className="btn-row">
          <button type="button" className="btn btn-tiny" onClick={() => save('svg')}>SVG</button>
          <button type="button" className="btn btn-tiny" onClick={() => save('png')}>PNG</button>
        </div>
      </div>
      <div ref={ref}>{children}</div>
      {note ? <p className="help chart-note">{note}</p> : null}
    </section>
  )
}

export function FrontierChart({
  cea,
  wtp,
  formatX,
  formatY,
  xLabel = 'Efecto',
  yLabel = 'Costo',
  wtpLabel = 'Umbral',
  labels,
}: {
  cea: CeaResult
  wtp: number
  formatX: (n: number) => string
  formatY: (n: number) => string
  xLabel?: string
  yLabel?: string
  wtpLabel?: string
  labels?: { frontier: string; dominated: string; extended: string; optimal: string }
}) {
  const rows = cea.strategies
  if (!rows.length) return null
  const legend = legendItems(rows, labels)
  const pad = { l: 92, r: 28, t: 28, b: 52 + (legend.length ? 22 : 0) }
  const w = 720
  const h = 420
  const [x0, x1] = paddedDomain(rows.map((row) => row.effect))
  const [y0, y1] = paddedDomain(rows.map((row) => row.cost), true)
  const X = (x: number) => pad.l + ((x - x0) / (x1 - x0 || 1)) * (w - pad.l - pad.r)
  const Y = (y: number) => h - pad.b - ((y - y0) / (y1 - y0 || 1)) * (h - pad.t - pad.b)
  const frontier = cea.frontierIds
    .map((id) => rows.find((row) => row.id === id))
    .filter((row): row is (typeof rows)[number] => Boolean(row))
  const optimal = rows.find((row) => row.id === cea.optimalId)
  const xTicks = tickValues(x0, x1, 4)
  const yTicks = tickValues(y0, y1, 4)
  const wtpLine = optimal ? clipSegment(x0, y0, x1, y1, optimal.effect, optimal.cost, wtp) : null
  return (
    <svg viewBox={`0 0 ${w} ${h}`} role="img" className="plot" style={{ fontFamily: 'var(--font, sans-serif)' }}>
      <text x={pad.l} y={16} fontSize="12" fill="currentColor">{yLabel}</text>
      {yTicks.map((tick) => (
        <g key={`y${tick}`}>
          <line x1={pad.l} y1={Y(tick)} x2={w - pad.r} y2={Y(tick)} stroke="currentColor" opacity="0.12" />
          <text x={pad.l - 8} y={Y(tick) + 4} textAnchor="end" fontSize="11" fill="currentColor">{formatY(tick)}</text>
        </g>
      ))}
      {xTicks.map((tick) => (
        <text key={`x${tick}`} x={X(tick)} y={h - pad.b + 18} textAnchor="middle" fontSize="11" fill="currentColor">{formatX(tick)}</text>
      ))}
      <line x1={pad.l} y1={pad.t} x2={pad.l} y2={h - pad.b} stroke="currentColor" opacity="0.45" />
      <line x1={pad.l} y1={h - pad.b} x2={w - pad.r} y2={h - pad.b} stroke="currentColor" opacity="0.45" />
      <text x={w - pad.r} y={h - pad.b + 34} textAnchor="end" fontSize="12" fill="currentColor">{xLabel}</text>
      {wtpLine && (
        <g>
          <line x1={X(wtpLine[0])} y1={Y(wtpLine[1])} x2={X(wtpLine[2])} y2={Y(wtpLine[3])} stroke={inkGold} strokeDasharray="5 4" />
          <text x={Math.min(w - pad.r - 4, Math.max(pad.l + 4, (X(wtpLine[0]) + X(wtpLine[2])) / 2))} y={pad.t + 12} textAnchor="middle" fontSize="11" fill={inkGold}>{wtpLabel}</text>
        </g>
      )}
      {frontier.length > 1 && (
        <polyline fill="none" stroke={inkGreen} strokeWidth="2.4" points={frontier.map((row) => `${X(row.effect)},${Y(row.cost)}`).join(' ')} />
      )}
      {rows.map((row, index) => {
        const px = X(row.effect)
        const py = Y(row.cost)
        const color = strategyColor(index)
        const short = row.name.length > 24 ? `${row.name.slice(0, 22)}…` : row.name
        const width = short.length * 6.4
        let anchor: 'start' | 'end' | 'middle' = 'start'
        let tx = px + 12
        if (tx + width > w - 10) {
          anchor = 'end'
          tx = px - 12
        }
        if (anchor === 'end' && tx - width < 10) {
          anchor = 'middle'
          tx = Math.min(w - 10 - width / 2, Math.max(10 + width / 2, px))
        }
        const ty = Math.max(pad.t + 12, anchor === 'middle' ? py - 16 : py - 10)
        return (
          <g key={row.id}>
            <title>{row.name}</title>
            <StrategyMark row={row} cx={px} cy={py} color={color} optimal={row.id === cea.optimalId} />
            <text x={tx} y={ty} textAnchor={anchor} fontSize="12" fill="currentColor">{short}</text>
          </g>
        )
      })}
      {legend.map((item, index) => (
        <g key={item.key} transform={`translate(${pad.l + index * 150}, ${h - 16})`}>
          <LegendSwatch kind={item.key} />
          <text x={16} y={4} fontSize="11" fill="currentColor">{item.label}</text>
        </g>
      ))}
    </svg>
  )
}

function StrategyMark({
  row,
  cx,
  cy,
  color,
  optimal,
}: {
  row: CeaResult['strategies'][number]
  cx: number
  cy: number
  color: string
  optimal: boolean
}) {
  if (row.status === 'extended') {
    return <polygon points={`${cx},${cy - 7} ${cx + 7},${cy} ${cx},${cy + 7} ${cx - 7},${cy}`} fill="none" stroke={color} strokeWidth="2" />
  }
  return (
    <g>
      {optimal && <circle cx={cx} cy={cy} r="11" fill="none" stroke={inkGold} strokeWidth="2" />}
      <circle cx={cx} cy={cy} r={optimal ? 5.5 : 5} fill={row.onFrontier ? color : 'transparent'} stroke={color} strokeWidth="2" />
    </g>
  )
}

function LegendSwatch({ kind }: { kind: string }) {
  if (kind === 'extended') return <polygon points="6,0 12,6 6,12 0,6" fill="none" stroke={inkBlue} strokeWidth="1.6" transform="translate(0,-6)" />
  if (kind === 'optimal') return <circle cx="6" cy="0" r="5.5" fill="none" stroke={inkGold} strokeWidth="2" />
  if (kind === 'dominated') return <circle cx="6" cy="0" r="4.5" fill="none" stroke={inkBlue} strokeWidth="1.8" />
  return <circle cx="6" cy="0" r="4.5" fill={inkGreen} />
}

function legendItems(
  rows: CeaResult['strategies'],
  labels?: { frontier: string; dominated: string; extended: string; optimal: string },
): { key: string; label: string }[] {
  const text = labels ?? { frontier: 'Frontera', dominated: 'Dominada', extended: 'Extendida', optimal: 'Óptima' }
  const items: { key: string; label: string }[] = []
  if (rows.some((row) => row.onFrontier)) items.push({ key: 'frontier', label: text.frontier })
  if (rows.some((row) => row.status === 'strong')) items.push({ key: 'dominated', label: text.dominated })
  if (rows.some((row) => row.status === 'extended')) items.push({ key: 'extended', label: text.extended })
  if (rows.some((row) => row.onFrontier)) items.push({ key: 'optimal', label: text.optimal })
  return items
}

function paddedDomain(values: number[], floorAtZero = false): [number, number] {
  let lo = Math.min(...values)
  let hi = Math.max(...values)
  const span = hi - lo
  const pad = span < 1e-9 ? Math.max(Math.abs(lo) * 0.08, 0.5) : span * 0.16
  lo -= pad
  hi += pad
  if (floorAtZero && Math.min(...values) >= 0 && lo < 0) lo = 0
  if (!(hi > lo)) hi = lo + 1
  return [lo, hi]
}

function aroundZero(values: number[]): [number, number] {
  const [lo, hi] = paddedDomain(values)
  return [Math.min(lo, 0), Math.max(hi, 0)]
}

function tickValues(lo: number, hi: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => lo + ((hi - lo) * index) / (count - 1))
}

/** Segment of the willingness-to-pay line through (effect, cost) that stays inside the plot. */
function clipSegment(x0: number, y0: number, x1: number, y1: number, effect: number, cost: number, wtp: number): [number, number, number, number] | null {
  const points: Array<[number, number]> = []
  for (const x of [x0, x1]) {
    const y = cost + wtp * (x - effect)
    if (y >= y0 - 1e-9 && y <= y1 + 1e-9) points.push([x, Math.min(y1, Math.max(y0, y))])
  }
  for (const y of [y0, y1]) {
    if (Math.abs(wtp) < 1e-12) continue
    const x = effect + (y - cost) / wtp
    if (x >= x0 - 1e-9 && x <= x1 + 1e-9) points.push([Math.min(x1, Math.max(x0, x)), y])
  }
  const unique = points.filter((point, index) => points.findIndex((other) => Math.abs(other[0] - point[0]) < 1e-6 && Math.abs(other[1] - point[1]) < 1e-6) === index)
  if (unique.length < 2) return null
  return [unique[0][0], unique[0][1], unique[unique.length - 1][0], unique[unique.length - 1][1]]
}

export function LineChart({
  series,
  yFormat,
  markZero = false,
}: {
  series: { name: string; color: string; points: { x: number; y: number }[] }[]
  yFormat: (n: number) => string
  /** Draw zero, and include it in the scale. Used when the series is a change from the base case. */
  markZero?: boolean
}) {
  const all = series.flatMap((item) => item.points)
  if (!all.length) return null
  const w = 640
  const h = 300
  const pad = { l: 78, r: 16, t: 28, b: 28 }
  const xs = all.map((point) => point.x)
  const ys = all.map((point) => point.y)
  if (markZero) ys.push(0)
  const x0 = Math.min(...xs)
  const x1 = Math.max(...xs)
  const y0 = Math.min(...ys)
  const y1 = Math.max(...ys)
  const X = (x: number) => pad.l + ((x - x0) / (x1 - x0 || 1)) * (w - pad.l - pad.r)
  const Y = (y: number) => h - pad.b - ((y - y0) / (y1 - y0 || 1)) * (h - pad.t - pad.b)
  const slot = Math.min(150, (w - pad.l - pad.r) / Math.max(1, series.length))
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="plot" role="img" style={{ fontFamily: 'var(--font, sans-serif)' }}>
      {series.map((item, index) => (
        <text key={item.name} x={pad.l + index * slot} y={16} fontSize="11" fill={item.color}>{item.name}</text>
      ))}
      <line x1={pad.l} y1={pad.t} x2={pad.l} y2={h - pad.b} stroke="currentColor" opacity="0.35" />
      <line x1={pad.l} y1={h - pad.b} x2={w - pad.r} y2={h - pad.b} stroke="currentColor" opacity="0.35" />
      {series.map((item) => (
        <polyline key={item.name} fill="none" stroke={item.color} strokeWidth="2" points={item.points.map((point) => `${X(point.x)},${Y(point.y)}`).join(' ')} />
      ))}
      {markZero && <line x1={pad.l} y1={Y(0)} x2={w - pad.r} y2={Y(0)} stroke="currentColor" strokeDasharray="5 4" strokeWidth="1.4" />}
      <text x={pad.l - 8} y={pad.t + 4} textAnchor="end" fontSize="11" fill="currentColor">{yFormat(y1)}</text>
      <text x={pad.l - 8} y={h - pad.b} textAnchor="end" fontSize="11" fill="currentColor">{yFormat(y0)}</text>
    </svg>
  )
}

export function TornadoChart({
  bars,
  base = 0,
  format,
  lowLabel = 'Valor bajo',
  highLabel = 'Valor alto',
  baseLabel = 'Caso base',
}: {
  bars: { label: string; low: number; high: number }[]
  base?: number
  format: (n: number) => string
  lowLabel?: string
  highLabel?: string
  baseLabel?: string
}) {
  if (!bars.length) return null
  const extent = Math.max(...bars.flatMap((bar) => [Math.abs(bar.low - base), Math.abs(bar.high - base)]), 1)
  const lo = base - extent * 1.08
  const hi = base + extent * 1.08
  const w = 760
  const labelW = 168
  const right = 78
  const rowH = 32
  const top = 28
  const h = top + bars.length * rowH + 22
  const X = (value: number) => labelW + ((value - lo) / (hi - lo)) * (w - labelW - right)
  const mid = X(base)
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="plot" role="img" style={{ fontFamily: 'var(--font, sans-serif)' }}>
      <rect x={labelW} y={6} width={10} height={10} rx="2" fill={inkBlue} />
      <text x={labelW + 14} y={15} fontSize="11" fill="currentColor">{lowLabel}</text>
      <rect x={labelW + 110} y={6} width={10} height={10} rx="2" fill={inkGold} />
      <text x={labelW + 124} y={15} fontSize="11" fill="currentColor">{highLabel}</text>
      <text x={mid + 6} y={15} fontSize="11" fill="currentColor">{baseLabel}</text>
      <line x1={mid} y1={22} x2={mid} y2={h - 6} stroke="currentColor" strokeDasharray="3 3" opacity="0.55" />
      {[lo, base, hi].map((tick) => (
        <text key={tick} x={Math.min(w - 4, Math.max(labelW, X(tick)))} y={h - 2} textAnchor={tick === hi ? 'end' : tick === lo ? 'start' : 'middle'} fontSize="10" fill="currentColor">{format(tick)}</text>
      ))}
      {bars.map((bar, index) => {
        const y = top + index * rowH + 6
        const segments = [
          { end: bar.low, color: inkBlue },
          { end: bar.high, color: inkGold },
        ].sort((a, b) => Math.abs(b.end - base) - Math.abs(a.end - base))
        const shown = bar.label.length > 22 ? `${bar.label.slice(0, 21)}…` : bar.label
        return (
          <g key={bar.label}>
            <title>{`${bar.label}: ${format(bar.low)} → ${format(bar.high)}`}</title>
            <text x={8} y={y + 11} fontSize="12" fill="currentColor">{shown}</text>
            <text x={Math.min(mid, X(bar.low)) - 4} y={y + 11} textAnchor="end" fontSize="10" fill="currentColor">{format(bar.low)}</text>
            <text x={Math.max(mid, X(bar.high)) + 4} y={y + 11} fontSize="10" fill="currentColor">{format(bar.high)}</text>
            {segments.map((segment) => {
              const width = Math.abs(X(segment.end) - mid)
              if (width < 1.5) return null
              return (
                <rect
                  key={segment.color}
                  x={Math.min(mid, X(segment.end))}
                  y={y}
                  width={width}
                  height={14}
                  rx="2"
                  fill={segment.color}
                />
              )
            })}
          </g>
        )
      })}
    </svg>
  )
}

export function HeatGrid({
  cells,
  colorOf,
  xLabel = '',
  yLabel = '',
  formatX = (value) => String(value),
  formatY = (value) => String(value),
  lowToHigh = 'bajo → alto',
}: {
  cells: { x: number; y: number; bestId: string }[]
  colorOf: (id: string) => string
  xLabel?: string
  yLabel?: string
  formatX?: (n: number) => string
  formatY?: (n: number) => string
  lowToHigh?: string
}) {
  const plot = 260
  const left = 86
  const top = 18
  const right = 12
  const bottom = 54
  const w = left + plot + right
  const h = top + plot + bottom
  const xs = [...new Set(cells.map((item) => item.x))].sort((a, b) => a - b)
  const ys = [...new Set(cells.map((item) => item.y))].sort((a, b) => a - b)
  const cellW = plot / Math.max(1, xs.length)
  const cellH = plot / Math.max(1, ys.length)
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="plot" role="img" style={{ fontFamily: 'var(--font, sans-serif)' }}>
      <text transform={`translate(16 ${top + plot / 2}) rotate(-90)`} textAnchor="middle" fontSize="12" fill="currentColor">{yLabel} · {lowToHigh}</text>
      {cells.map((item) => (
        <rect
          key={`${item.x}-${item.y}`}
          x={left + xs.indexOf(item.x) * cellW}
          y={top + (ys.length - 1 - ys.indexOf(item.y)) * cellH}
          width={cellW - 1}
          height={cellH - 1}
          fill={colorOf(item.bestId)}
        />
      ))}
      {ys.length > 0 && (
        <>
          <text x={left - 6} y={top + 10} textAnchor="end" fontSize="10" fill="currentColor">{formatY(ys[ys.length - 1])}</text>
          <text x={left - 6} y={top + plot} textAnchor="end" fontSize="10" fill="currentColor">{formatY(ys[0])}</text>
        </>
      )}
      {xs.length > 0 && (
        <>
          <text x={left} y={top + plot + 16} fontSize="10" fill="currentColor">{formatX(xs[0])}</text>
          <text x={left + plot} y={top + plot + 16} textAnchor="end" fontSize="10" fill="currentColor">{formatX(xs[xs.length - 1])}</text>
        </>
      )}
      <text x={left} y={h - 8} fontSize="12" fill="currentColor">{xLabel} · {lowToHigh}</text>
    </svg>
  )
}

export function StackedArea({
  stages,
  series,
}: {
  stages: number[]
  series: { id: string; name: string; color: string; values: number[] }[]
}) {
  if (!stages.length) return null
  const w = 640
  const legendRows = Math.ceil(series.length / 3)
  const h = 250 + legendRows * 18
  const pad = { l: 44, r: 16, t: 16, b: 36 + legendRows * 16 }
  const X = (i: number) => pad.l + (i / Math.max(1, stages.length - 1)) * (w - pad.l - pad.r)
  const totals = stages.map((_, index) => series.reduce((sum, item) => sum + (item.values[index] ?? 0), 0))
  const max = Math.max(...totals, 1)
  const Y = (v: number) => h - pad.b - (v / max) * (h - pad.t - pad.b)
  let base = stages.map(() => 0)
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="plot" role="img" style={{ fontFamily: 'var(--font, sans-serif)' }}>
      <text x={8} y={pad.t + 4} fontSize="11" fill="currentColor">{formatAxis(max)}</text>
      <text x={8} y={h - pad.b} fontSize="11" fill="currentColor">0</text>
      <text x={pad.l} y={h - pad.b + 16} fontSize="11" fill="currentColor">{stages[0]}</text>
      <text x={w - pad.r} y={h - pad.b + 16} textAnchor="end" fontSize="11" fill="currentColor">{stages[stages.length - 1]}</text>
      {series.map((item) => {
        const top = base.map((value, index) => value + (item.values[index] ?? 0))
        const d = [
          ...top.map((value, index) => `${index === 0 ? 'M' : 'L'} ${X(index)} ${Y(value)}`),
          ...base.map((value, index) => `L ${X(index)} ${Y(value)}`).reverse(),
          'Z',
        ].join(' ')
        base = top
        return <path key={item.id} d={d} fill={item.color} opacity="0.9" />
      })}
      {series.map((item, index) => (
        <g key={item.id} transform={`translate(${pad.l + (index % 3) * 190}, ${h - 12 - (legendRows - 1 - Math.floor(index / 3)) * 16})`}>
          <rect x="0" y="-9" width="10" height="10" rx="2" fill={item.color} />
          <text x="14" y="0" fontSize="11" fill="currentColor">{item.name}</text>
        </g>
      ))}
    </svg>
  )
}

function confidenceEllipse(xs: number[], ys: number[]): { cx: number; cy: number; rx: number; ry: number; angle: number } | null {
  if (xs.length < 3) return null
  const n = xs.length
  const cx = xs.reduce((sum, value) => sum + value, 0) / n
  const cy = ys.reduce((sum, value) => sum + value, 0) / n
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - cx) ** 2
    syy += (ys[i] - cy) ** 2
    sxy += (xs[i] - cx) * (ys[i] - cy)
  }
  sxx /= n - 1
  syy /= n - 1
  sxy /= n - 1
  const trace = sxx + syy
  const det = sxx * syy - sxy * sxy
  const gap = Math.sqrt(Math.max(0, trace * trace / 4 - det))
  const l1 = trace / 2 + gap
  const l2 = trace / 2 - gap
  if (!(l1 > 0) || !(l2 > 0)) return null
  const angle = Math.abs(sxy) < 1e-12 ? (sxx >= syy ? 0 : Math.PI / 2) : Math.atan2(l1 - sxx, sxy)
  const scale = Math.sqrt(5.991) // chi-square 95% with 2 df
  return { cx, cy, rx: Math.sqrt(l1) * scale, ry: Math.sqrt(l2) * scale, angle }
}

function formatAxis(value: number): string {
  if (value >= 100) return String(Math.round(value))
  return value.toFixed(2)
}

export function ScatterPlane({
  summary,
  wtp,
  colors,
  names = {},
  xLabel = 'Δ efecto',
  yLabel = 'Δ costo',
}: {
  summary: PSASummary
  wtp: number
  colors: Record<string, string>
  names?: Record<string, string>
  xLabel?: string
  yLabel?: string
}) {
  const points = summary.scatter
  if (!points.length) return null
  const ids = [...new Set(points.map((point) => point.strategyId))]
  const w = 640
  const h = 380
  const pad = { l: 64, r: 18, t: 22, b: 48 + Math.ceil(ids.length / 3) * 16 }
  const [xLo, xHi] = aroundZero(points.map((point) => point.incrementalEffect))
  const [yLo, yHi] = aroundZero(points.map((point) => point.incrementalCost))
  const X = (x: number) => pad.l + ((x - xLo) / (xHi - xLo || 1)) * (w - pad.l - pad.r)
  const Y = (y: number) => h - pad.b - ((y - yLo) / (yHi - yLo || 1)) * (h - pad.t - pad.b)
  const threshold = clipSegment(xLo, yLo, xHi, yHi, 0, 0, wtp)
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="plot" role="img" style={{ fontFamily: 'var(--font, sans-serif)' }}>
      <text x={pad.l} y={16} fontSize="12" fill="currentColor">{yLabel}</text>
      <text x={w - pad.r} y={h - pad.b + 28} textAnchor="end" fontSize="12" fill="currentColor">{xLabel}</text>
      <line x1={pad.l} y1={Y(0)} x2={w - pad.r} y2={Y(0)} stroke="currentColor" opacity="0.3" />
      <line x1={X(0)} y1={pad.t} x2={X(0)} y2={h - pad.b} stroke="currentColor" opacity="0.3" />
      {threshold && <line x1={X(threshold[0])} y1={Y(threshold[1])} x2={X(threshold[2])} y2={Y(threshold[3])} stroke={inkGold} strokeDasharray="4 4" />}
      {ids.map((id) => {
        const cloud = points.filter((point) => point.strategyId === id)
        const ellipse = confidenceEllipse(cloud.map((point) => point.incrementalEffect), cloud.map((point) => point.incrementalCost))
        if (!ellipse) return null
        return <ellipse key={`e-${id}`} cx={X(ellipse.cx)} cy={Y(ellipse.cy)} rx={Math.abs(X(ellipse.cx + ellipse.rx) - X(ellipse.cx))} ry={Math.abs(Y(ellipse.cy + ellipse.ry) - Y(ellipse.cy))} fill="none" stroke={colors[id] ?? inkGreen} strokeWidth="1.4" opacity="0.85" transform={`rotate(${-ellipse.angle * 180 / Math.PI} ${X(ellipse.cx)} ${Y(ellipse.cy)})`} />
      })}
      {points.map((point, index) => (
        <circle key={index} cx={X(point.incrementalEffect)} cy={Y(point.incrementalCost)} r="2.4" fill={colors[point.strategyId] ?? inkGreen} opacity="0.55" />
      ))}
      {ids.map((id, index) => (
        <g key={id} transform={`translate(${pad.l + (index % 3) * 190}, ${h - 18 - (Math.ceil(ids.length / 3) - 1 - Math.floor(index / 3)) * 16})`}>
          <circle cx="0" cy="-3" r="4" fill={colors[id] ?? inkGreen} />
          <text x="10" y="0" fontSize="11" fill="currentColor">{names[id] ?? id}</text>
        </g>
      ))}
    </svg>
  )
}

export function CeacChart({
  summary,
  names,
  wtp,
  formatX,
  ceafLabel = 'CEAF',
  wtpLabel = 'Umbral',
}: {
  summary: PSASummary
  names: Record<string, string>
  wtp?: number
  formatX?: (n: number) => string
  ceafLabel?: string
  wtpLabel?: string
}) {
  const ids = Object.keys(summary.ceac[0]?.probability ?? {})
  if (!ids.length || !summary.ceac.length) return null
  const series = ids.map((id, index) => ({
    id,
    name: names[id] ?? id,
    color: strategyColor(index),
    points: summary.ceac.map((row) => ({ x: row.wtp, y: row.probability[id] ?? 0 })),
  }))
  const legendCount = series.length + 1
  const legendRows = Math.ceil(legendCount / 3)
  const w = 720
  const h = 360 + legendRows * 4
  const pad = { l: 52, r: 18, t: 16, b: 46 + legendRows * 18 }
  const xs = summary.ceac.map((row) => row.wtp)
  const x0 = Math.min(...xs)
  const x1 = Math.max(...xs)
  const X = (x: number) => pad.l + ((x - x0) / (x1 - x0 || 1)) * (w - pad.l - pad.r)
  const Y = (y: number) => h - pad.b - y * (h - pad.t - pad.b)
  const fmt = formatX ?? ((value: number) => String(Math.round(value)))
  const yTicks = [0, 0.25, 0.5, 0.75, 1]
  const xTicks = tickValues(x0, x1, 5)
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="plot" role="img" style={{ fontFamily: 'var(--font, sans-serif)' }}>
      {yTicks.map((tick) => (
        <g key={tick}>
          <line x1={pad.l} y1={Y(tick)} x2={w - pad.r} y2={Y(tick)} stroke="currentColor" opacity="0.12" />
          <text x={pad.l - 8} y={Y(tick) + 4} textAnchor="end" fontSize="11" fill="currentColor">{`${Math.round(tick * 100)}%`}</text>
        </g>
      ))}
      {xTicks.map((tick) => (
        <text key={tick} x={X(tick)} y={h - pad.b + 16} textAnchor="middle" fontSize="11" fill="currentColor">{fmt(tick)}</text>
      ))}
      <line x1={pad.l} y1={pad.t} x2={pad.l} y2={h - pad.b} stroke="currentColor" opacity="0.45" />
      <line x1={pad.l} y1={h - pad.b} x2={w - pad.r} y2={h - pad.b} stroke="currentColor" opacity="0.45" />
      {wtp !== undefined && wtp >= x0 && wtp <= x1 && (
        <g>
          <line x1={X(wtp)} y1={pad.t} x2={X(wtp)} y2={h - pad.b} stroke={inkGold} strokeDasharray="4 3" />
          <text x={X(wtp) + 4} y={pad.t + 12} fontSize="11" fill={inkGold}>{wtpLabel}</text>
        </g>
      )}
      {series.map((item) => (
        <polyline key={item.id} fill="none" stroke={item.color} strokeWidth="2.2" points={item.points.map((point) => `${X(point.x)},${Y(point.y)}`).join(' ')} />
      ))}
      <polyline
        fill="none"
        stroke="#1a2420"
        strokeWidth="1.6"
        strokeDasharray="5 3"
        points={summary.ceaf.map((row) => `${X(row.wtp)},${Y(row.probability)}`).join(' ')}
      />
      {series.map((item, index) => (
        <g key={item.id} transform={`translate(${pad.l + (index % 3) * 220}, ${h - 16 - (legendRows - 1 - Math.floor(index / 3)) * 18})`}>
          <line x1="0" y1="-4" x2="16" y2="-4" stroke={item.color} strokeWidth="2.4" />
          <text x="22" y="0" fontSize="11" fill="currentColor">{item.name}</text>
        </g>
      ))}
      <g transform={`translate(${pad.l + (series.length % 3) * 220}, ${h - 16 - (legendRows - 1 - Math.floor(series.length / 3)) * 18})`}>
        <line x1="0" y1="-4" x2="16" y2="-4" stroke="#1a2420" strokeWidth="1.6" strokeDasharray="4 2" />
        <text x="22" y="0" fontSize="11" fill="currentColor">{ceafLabel}</text>
      </g>
    </svg>
  )
}

export function GroupedBars({
  categories,
  a,
  b,
  aLabel,
  bLabel,
}: {
  categories: string[]
  a: number[]
  b: number[]
  aLabel: string
  bLabel: string
}) {
  const max = Math.max(...a, ...b, 1)
  const w = 560
  const h = 240
  const slot = (w - 40) / Math.max(1, categories.length)
  const H = (value: number) => (value / max) * (h - 40)
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="plot">
      {categories.map((category, index) => (
        <g key={category}>
          <rect x={28 + index * slot} y={h - 24 - H(a[index] ?? 0)} width={slot * 0.32} height={H(a[index] ?? 0)} fill={inkBlue} rx="3" />
          <rect x={28 + index * slot + slot * 0.34} y={h - 24 - H(b[index] ?? 0)} width={slot * 0.32} height={H(b[index] ?? 0)} fill={inkGreen} rx="3" />
          <text x={28 + index * slot} y={h - 8} fontSize="11">{category}</text>
        </g>
      ))}
      <text x={8} y={14} fontSize="11" fill={inkBlue}>{aLabel}</text>
      <text x={120} y={14} fontSize="11" fill={inkGreen}>{bLabel}</text>
    </svg>
  )
}
