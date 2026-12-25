import { analyzeCea } from './cea'
import { netMonetaryBenefit } from './payoffs'
import type { EffectDirection } from './types'
import { rollback, type StrategyValue } from './tree'
import type { HealthModel } from './types'

export type OutcomeKind = 'cost' | 'effect' | 'nmb' | 'icer'

export interface OneWayPoint {
  x: number
  values: Record<string, number>
}

export function oneWay(
  model: HealthModel,
  variable: string,
  low: number,
  high: number,
  steps: number,
  outcome: OutcomeKind,
  strategyId?: string,
): OneWayPoint[] {
  const count = Math.max(2, steps)
  const points: OneWayPoint[] = []
  for (let i = 0; i < count; i++) {
    const x = low + ((high - low) * i) / (count - 1)
    points.push({ x, values: outcomesAt(model, { [variable]: x }, outcome, strategyId) })
  }
  return points
}

export interface TornadoBar {
  variable: string
  low: number
  high: number
  atLow: number
  atHigh: number
  swing: number
}

export function tornado(model: HealthModel, outcome: OutcomeKind, strategyId?: string): TornadoBar[] {
  const bars: TornadoBar[] = []
  for (const variable of model.variables) {
    if (variable.low === undefined || variable.high === undefined) continue
    const atLow = single(model, { [variable.name]: variable.low }, outcome, strategyId)
    const atHigh = single(model, { [variable.name]: variable.high }, outcome, strategyId)
    if (!Number.isFinite(atLow) || !Number.isFinite(atHigh)) continue
    bars.push({
      variable: variable.name,
      low: variable.low,
      high: variable.high,
      atLow,
      atHigh,
      swing: Math.abs(atHigh - atLow),
    })
  }
  return bars.sort((a, b) => b.swing - a.swing)
}

/** Outcome minus its value in the base case, so a flat line means the variable does not matter. */
export function changeFromBase(points: OneWayPoint[], baseline: Record<string, number>): OneWayPoint[] {
  return points.map((point) => ({
    x: point.x,
    values: Object.fromEntries(Object.entries(point.values).map(([id, value]) => [id, value - (baseline[id] ?? 0)])),
  }))
}

/** Strategy whose result moves the most across the variable ranges. Tornado charts should open on this one. */
export function widestStrategy(model: HealthModel, outcome: OutcomeKind): string | undefined {
  const strategies = analyzeCea(rollback(model).strategies, model.preferences).strategies
  let bestId: string | undefined
  let best = -1
  for (const strategy of strategies) {
    const swing = tornado(model, outcome, strategy.id).reduce((sum, bar) => sum + bar.swing, 0)
    if (swing > best) {
      best = swing
      bestId = strategy.id
    }
  }
  return bestId
}

export interface TwoWayCell {
  x: number
  y: number
  value: number
  bestId: string
}

export function twoWay(
  model: HealthModel,
  xName: string,
  xLow: number,
  xHigh: number,
  yName: string,
  yLow: number,
  yHigh: number,
  steps: number,
  outcome: OutcomeKind,
  strategyId?: string,
): TwoWayCell[] {
  const count = Math.max(2, steps)
  const cells: TwoWayCell[] = []
  for (let i = 0; i < count; i++) {
    const x = xLow + ((xHigh - xLow) * i) / (count - 1)
    for (let j = 0; j < count; j++) {
      const y = yLow + ((yHigh - yLow) * j) / (count - 1)
      const result = rollback(model, { fixed: { [xName]: x, [yName]: y } })
      const cea = analyzeCea(result.strategies, model.preferences)
      const focus = strategyId ?? cea.optimalId
      cells.push({
        x,
        y,
        value: readOutcome(result.strategies, cea, focus, outcome, model.preferences.wtp, focus, model.preferences.effectDirection ?? 'maximize'),
        bestId: cea.optimalId,
      })
    }
  }
  return cells
}

export function threshold(
  model: HealthModel,
  variable: string,
  low: number,
  high: number,
  strategyA: string,
  strategyB: string,
  steps = 40,
): number | null {
  const count = Math.max(8, steps)
  const points = oneWay(model, variable, low, high, count, 'nmb')
  for (let i = 1; i < points.length; i++) {
    const prev = (points[i - 1].values[strategyA] ?? 0) - (points[i - 1].values[strategyB] ?? 0)
    const next = (points[i].values[strategyA] ?? 0) - (points[i].values[strategyB] ?? 0)
    if (Math.abs(prev) <= 1e-9) return points[i - 1].x
    if (prev > 0 !== next > 0 || Math.abs(next) <= 1e-9) {
      return bisectThreshold(model, variable, points[i - 1].x, points[i].x, strategyA, strategyB)
    }
  }
  return null
}

function nmbGap(model: HealthModel, variable: string, x: number, strategyA: string, strategyB: string): number {
  const values = outcomesAt(model, { [variable]: x }, 'nmb')
  return (values[strategyA] ?? 0) - (values[strategyB] ?? 0)
}

function bisectThreshold(model: HealthModel, variable: string, low: number, high: number, strategyA: string, strategyB: string): number {
  let a = low
  let b = high
  let fa = nmbGap(model, variable, a, strategyA, strategyB)
  for (let i = 0; i < 40; i++) {
    const mid = (a + b) / 2
    const fm = nmbGap(model, variable, mid, strategyA, strategyB)
    if (Math.abs(fm) <= 1e-8 || Math.abs(b - a) <= 1e-8) return mid
    if (fa > 0 === fm > 0) {
      a = mid
      fa = fm
    } else {
      b = mid
    }
  }
  return (a + b) / 2
}

function outcomesAt(model: HealthModel, fixed: Record<string, number>, outcome: OutcomeKind, strategyId?: string): Record<string, number> {
  const result = rollback(model, { fixed })
  const cea = analyzeCea(result.strategies, model.preferences)
  const values: Record<string, number> = {}
  for (const strategy of result.strategies) {
    values[strategy.id] = readOutcome(result.strategies, cea, strategyId ?? strategy.id, outcome, model.preferences.wtp, strategy.id, model.preferences.effectDirection ?? 'maximize')
  }
  return values
}

function single(model: HealthModel, fixed: Record<string, number>, outcome: OutcomeKind, strategyId?: string): number {
  const result = rollback(model, { fixed })
  const cea = analyzeCea(result.strategies, model.preferences)
  if (outcome === 'nmb' && !strategyId) {
    const optimal = cea.strategies.find((item) => item.id === cea.optimalId)
    return optimal?.nmb ?? 0
  }
  const focus = strategyId ?? cea.optimalId
  return readOutcome(result.strategies, cea, focus, outcome, model.preferences.wtp, focus, model.preferences.effectDirection ?? 'maximize')
}

function readOutcome(
  strategies: StrategyValue[],
  cea: ReturnType<typeof analyzeCea>,
  focus: string,
  outcome: OutcomeKind,
  wtp: number,
  rowId = focus,
  direction: EffectDirection = 'maximize',
): number {
  const strategy = strategies.find((item) => item.id === rowId) ?? strategies.find((item) => item.id === focus)
  if (!strategy) return 0
  if (outcome === 'cost') return strategy.cost
  if (outcome === 'effect') return strategy.effect
  if (outcome === 'nmb') return netMonetaryBenefit(strategy.effect, strategy.cost, wtp, direction)
  const row = cea.strategies.find((item) => item.id === strategy.id)
  if (!row) return Number.NaN
  if (row.status === 'strong' || row.status === 'extended') {
    return row.icerVsReference ?? Number.NaN
  }
  return row.icer ?? row.icerVsReference ?? Number.NaN
}
