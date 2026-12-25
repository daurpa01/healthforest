import type { CeaResult, CeaStrategy } from './cea'

export type ReadingTone = 'only' | 'dominant' | 'saves-and-gains' | 'worth-it' | 'cheapest'

export interface CeaReading {
  byCost: CeaStrategy[]
  optimal: CeaStrategy
  comparator: CeaStrategy | null
  next: CeaStrategy | null
  incrementalCost: number | null
  incrementalEffect: number | null
  icer: number | null
  nextIcer: number | null
  dominated: CeaStrategy[]
  extended: CeaStrategy[]
  tone: ReadingTone
  wtp: number
}

const EPS = 1e-9

/** Strategies in cost order, plus the plain-language choice against the willingness-to-pay threshold. */
export function readCea(cea: CeaResult): CeaReading {
  const byCost = [...cea.strategies].sort((a, b) => a.cost - b.cost || a.effect - b.effect || a.name.localeCompare(b.name))
  const optimal = cea.strategies.find((strategy) => strategy.id === cea.optimalId) ?? byCost[0]
  const frontier = cea.frontierIds
    .map((id) => cea.strategies.find((strategy) => strategy.id === id))
    .filter((strategy): strategy is CeaStrategy => Boolean(strategy))
  const index = frontier.findIndex((strategy) => strategy.id === optimal.id)
  const comparator = index > 0 ? frontier[index - 1] : null
  const next = index >= 0 && index < frontier.length - 1 ? frontier[index + 1] : null
  const incrementalCost = comparator ? optimal.cost - comparator.cost : null
  const incrementalEffect = comparator ? optimal.effect - comparator.effect : null
  const icer = ratio(incrementalCost, incrementalEffect)
  const nextIcer = next ? ratio(next.cost - optimal.cost, next.effect - optimal.effect) : null
  const dominated = cea.strategies.filter((strategy) => strategy.status === 'strong')
  const extended = cea.strategies.filter((strategy) => strategy.status === 'extended')
  const others = cea.strategies.filter((strategy) => strategy.id !== optimal.id)
  const minimize = cea.effectDirection === 'minimize'
  const gain = minimize ? -(incrementalEffect ?? 0) : (incrementalEffect ?? 0)
  const decisionIcer = incrementalCost !== null && Math.abs(gain) > EPS ? incrementalCost / gain : icer
  const dominatesAll =
    others.length > 0 &&
    others.every((strategy) => {
      const better = minimize ? optimal.effect <= strategy.effect + EPS : optimal.effect >= strategy.effect - EPS
      const strictBetter = minimize ? optimal.effect < strategy.effect - EPS : optimal.effect > strategy.effect + EPS
      return optimal.cost <= strategy.cost + EPS && better && (optimal.cost < strategy.cost - EPS || strictBetter)
    })
  let tone: ReadingTone = 'cheapest'
  if (cea.strategies.length <= 1) tone = 'only'
  else if (dominatesAll) tone = 'dominant'
  else if (comparator && incrementalCost !== null && incrementalCost < -EPS && gain > EPS) tone = 'saves-and-gains'
  else if (comparator && decisionIcer !== null && decisionIcer <= cea.wtp + 1e-6 && gain > EPS) tone = 'worth-it'
  return {
    byCost,
    optimal,
    comparator,
    next,
    incrementalCost,
    incrementalEffect,
    icer,
    nextIcer,
    dominated,
    extended,
    tone,
    wtp: cea.wtp,
  }
}

export interface SentenceParts {
  wtp: string
  unit: string
  cost: string
  effect: string
  icer: string
  nextIcer: string
  incCost: string
  incEffect: string
  savings: string
}

/** One sentence a reader can quote. Numbers arrive already formatted. */
export function readingSentence(reading: CeaReading, parts: SentenceParts, lang: 'es' | 'en'): string {
  const name = reading.optimal.name
  const comparator = reading.comparator?.name ?? ''
  const next = reading.next?.name ?? ''
  const body =
    lang === 'es' ? spanishBody(reading, parts, name, comparator) : englishBody(reading, parts, name, comparator)
  const aside = nextClause(reading, parts, lang, name, next)
  const tail = dominanceTail(reading, lang)
  return `${body}${aside}${tail}`
}

function spanishBody(reading: CeaReading, parts: SentenceParts, name: string, comparator: string): string {
  const lead = `Con un umbral de ${parts.wtp} por ${parts.unit}`
  if (reading.tone === 'only') return `Solo hay una estrategia: ${name}. Cuesta ${parts.cost} y el efecto es ${parts.effect}.`
  if (reading.tone === 'dominant') return `${lead}, ${name} domina a las demás: cuesta menos y produce más efecto.`
  if (reading.tone === 'saves-and-gains') {
    return `${lead}, ${name} domina a ${comparator}: cuesta ${parts.savings} menos y aporta ${parts.incEffect} más de efecto.`
  }
  if (reading.tone === 'worth-it') {
    return `${lead}, conviene ${name} frente a ${comparator}: cuesta ${parts.incCost} más y aporta ${parts.incEffect} de efecto. El RCEI es ${parts.icer}, por debajo del umbral.`
  }
  return `${lead}, conviene ${name}, la de menor costo en la frontera eficiente.`
}

function englishBody(reading: CeaReading, parts: SentenceParts, name: string, comparator: string): string {
  const lead = `At a threshold of ${parts.wtp} per ${parts.unit}`
  if (reading.tone === 'only') return `There is only one strategy: ${name}. It costs ${parts.cost} and the effect is ${parts.effect}.`
  if (reading.tone === 'dominant') return `${lead}, ${name} dominates the others: it costs less and produces more effect.`
  if (reading.tone === 'saves-and-gains') {
    return `${lead}, ${name} dominates ${comparator}: it costs ${parts.savings} less and adds ${parts.incEffect} of effect.`
  }
  if (reading.tone === 'worth-it') {
    return `${lead}, ${name} is worth it versus ${comparator}: it costs ${parts.incCost} more and adds ${parts.incEffect} of effect. The ICER is ${parts.icer}, below the threshold.`
  }
  return `${lead}, ${name} is the better choice: it is the least costly strategy on the efficient frontier.`
}

function nextClause(reading: CeaReading, parts: SentenceParts, lang: 'es' | 'en', name: string, next: string): string {
  if (!reading.next || reading.nextIcer === null || reading.nextIcer <= reading.wtp + 1e-6) return ''
  if (lang === 'es') return ` ${next} queda fuera: su RCEI frente a ${name} es ${parts.nextIcer}, por encima del umbral.`
  return ` ${next} is left out: its ICER versus ${name} is ${parts.nextIcer}, above the threshold.`
}

function dominanceTail(reading: CeaReading, lang: 'es' | 'en'): string {
  const bits: string[] = []
  const dominated =
    reading.tone === 'dominant'
      ? []
      : reading.dominated.filter((strategy) => reading.tone !== 'saves-and-gains' || strategy.id !== reading.comparator?.id)
  if (dominated.length) {
    const names = dominated.map((strategy) => strategy.name).join(', ')
    bits.push(
      lang === 'es'
        ? dominated.length === 1
          ? `${names} está dominada: otra estrategia cuesta menos o igual y rinde al menos lo mismo.`
          : `${names} están dominadas: otra estrategia cuesta menos o igual y rinde al menos lo mismo.`
        : dominated.length === 1
          ? `${names} is dominated: another strategy costs no more and does at least as well.`
          : `${names} are dominated: another strategy costs no more and does at least as well.`,
    )
  }
  if (reading.extended.length) {
    const names = reading.extended.map((strategy) => strategy.name).join(', ')
    bits.push(
      lang === 'es'
        ? reading.extended.length === 1
          ? `${names} sale por dominancia extendida: una mezcla de las estrategias vecinas da más efecto a menor costo.`
          : `${names} salen por dominancia extendida: una mezcla de las estrategias vecinas da más efecto a menor costo.`
        : reading.extended.length === 1
          ? `${names} is extendedly dominated: a mix of the neighbouring strategies gives more effect at a lower cost.`
          : `${names} are extendedly dominated: a mix of the neighbouring strategies gives more effect at a lower cost.`,
    )
  }
  return bits.length ? ` ${bits.join(' ')}` : ''
}

function ratio(cost: number | null, effect: number | null): number | null {
  if (cost === null || effect === null || Math.abs(effect) < EPS) return null
  return cost / effect
}
