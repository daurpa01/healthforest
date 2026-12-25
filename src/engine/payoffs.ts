import type { DecisionRule, EffectDirection, PayoffDef, PayoffMap } from './types'

/** Signed effect used for ranking: minimizing DALYs is the same decision as maximizing −DALYs. */
export function signedEffect(effect: number, direction: EffectDirection = 'maximize'): number {
  return direction === 'minimize' ? -effect : effect
}

export function payoffIds(payoffs: PayoffDef[]): string[] {
  return payoffs.map((p) => p.id)
}

export function zeroPayoffs(ids: string[]): PayoffMap {
  const out: PayoffMap = {}
  for (const id of ids) out[id] = 0
  return out
}

export function addPayoffs(a: PayoffMap, b: PayoffMap, ids: string[]): PayoffMap {
  const out: PayoffMap = {}
  for (const id of ids) out[id] = (a[id] ?? 0) + (b[id] ?? 0)
  return out
}

export function scalePayoffs(a: PayoffMap, k: number, ids: string[]): PayoffMap {
  const out: PayoffMap = {}
  for (const id of ids) out[id] = (a[id] ?? 0) * k
  return out
}

export function costId(payoffs: PayoffDef[]): string {
  return payoffs.find((p) => p.role === 'cost')?.id ?? 'cost'
}

export function effectId(payoffs: PayoffDef[]): string {
  return payoffs.find((p) => p.role === 'effect')?.id ?? 'effect'
}

export function netMonetaryBenefit(effect: number, cost: number, wtp: number, direction: EffectDirection = 'maximize'): number {
  return signedEffect(effect, direction) * wtp - cost
}

export function netHealthBenefit(effect: number, cost: number, wtp: number, direction: EffectDirection = 'maximize'): number {
  const signed = signedEffect(effect, direction)
  if (wtp === 0) return signed
  return signed - cost / wtp
}

export function decisionScore(cost: number, effect: number, rule: DecisionRule, wtp: number, direction: EffectDirection = 'maximize'): number {
  switch (rule) {
    case 'cost':
      return -cost
    case 'effect':
      return signedEffect(effect, direction)
    case 'nhb':
      return netHealthBenefit(effect, cost, wtp, direction)
    case 'nmb':
    default:
      return netMonetaryBenefit(effect, cost, wtp, direction)
  }
}
