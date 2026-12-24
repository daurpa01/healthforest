import { describe, expect, it } from 'vitest'
import { analyzeCea } from './cea'
import { readCea, readingSentence, type SentenceParts } from './narrative'
import { rollback } from './tree'
import { decisionExample } from '../model/examples'

const parts: SentenceParts = {
  wtp: '$20.000',
  unit: 'AVAC',
  cost: '$1.200',
  effect: '0,70',
  icer: '$5.000',
  nextIcer: '$22.500',
  incCost: '$1.000',
  incEffect: '0,20',
  savings: '$0',
}

describe('lectura de costo-efectividad', () => {
  const model = decisionExample()
  const base = analyzeCea(rollback(model).strategies, model.preferences)

  it('ordena por costo y dice si el RCEI cabe en el umbral', () => {
    const reading = readCea(base)
    expect(reading.byCost.map((row) => row.name)).toEqual(['No tratar', 'Estándar', 'Nuevo', 'Combinada'])
    expect(reading.tone).toBe('worth-it')
    expect(reading.optimal.name).toBe('Estándar')
    expect(reading.comparator?.name).toBe('No tratar')
    expect(reading.incrementalCost).toBeCloseTo(1000)
    expect(reading.incrementalEffect).toBeCloseTo(0.2)
    expect(reading.icer).toBeCloseTo(5000)
    expect(reading.next?.name).toBe('Nuevo')
    expect(reading.nextIcer).toBeCloseTo(22500)
    expect(reading.dominated.map((row) => row.name)).toEqual(['Combinada'])
    const text = readingSentence(reading, parts, 'es')
    expect(text).toContain('conviene Estándar frente a No tratar')
    expect(text).toContain('por debajo del umbral')
    expect(text).toContain('Nuevo queda fuera')
    expect(text).toContain('$22.500')
    expect(text).toContain('Combinada está dominada')
  })

  it('adopta el tratamiento nuevo cuando el umbral cubre su RCEI', () => {
    const reading = readCea(analyzeCea(rollback(model).strategies, { ...model.preferences, wtp: 50000 }))
    expect(reading.tone).toBe('worth-it')
    expect(reading.optimal.name).toBe('Nuevo')
    expect(reading.comparator?.name).toBe('Estándar')
    expect(reading.icer).toBeCloseTo(22500)
    const text = readingSentence(reading, { ...parts, wtp: '$50.000', incCost: '$3.600', incEffect: '0,16' }, 'es')
    expect(text).toContain('conviene Nuevo frente a Estándar')
    expect(text).not.toContain('queda fuera')
  })

  it('se queda con la más barata si el primer salto supera el umbral', () => {
    const reading = readCea(analyzeCea(rollback(model).strategies, { ...model.preferences, wtp: 1000 }))
    expect(reading.tone).toBe('cheapest')
    expect(reading.optimal.name).toBe('No tratar')
    const text = readingSentence(reading, { ...parts, wtp: '$1.000', nextIcer: '$5.000' }, 'es')
    expect(text).toContain('menor costo en la frontera')
    expect(text).toContain('Estándar queda fuera')
  })

  it('nombra dominancia fuerte y extendida', () => {
    const cea = analyzeCea(
      [
        { id: 'a', nodeId: 'a', name: 'A', cost: 100, effect: 1, payoffs: { cost: 100, effect: 1 } },
        { id: 'b', nodeId: 'b', name: 'B', cost: 300, effect: 2, payoffs: { cost: 300, effect: 2 } },
        { id: 'c', nodeId: 'c', name: 'C', cost: 360, effect: 3, payoffs: { cost: 360, effect: 3 } },
        { id: 'd', nodeId: 'd', name: 'D', cost: 400, effect: 1.5, payoffs: { cost: 400, effect: 1.5 } },
      ],
      { wtp: 10000, decisionRule: 'nmb', referenceStrategyId: 'a' },
    )
    const reading = readCea(cea)
    expect(reading.byCost.map((row) => row.name)).toEqual(['A', 'B', 'C', 'D'])
    expect(reading.tone).toBe('worth-it')
    expect(reading.optimal.name).toBe('C')
    expect(reading.comparator?.name).toBe('A')
    expect(reading.icer).toBeCloseTo(130)
    expect(reading.extended.map((row) => row.name)).toEqual(['B'])
    expect(reading.dominated.map((row) => row.name)).toEqual(['D'])
    const text = readingSentence(reading, { ...parts, wtp: '$10.000', icer: '$130', incCost: '$260', incEffect: '2' }, 'es')
    expect(text).toContain('conviene C frente a A')
    expect(text).toContain('B sale por dominancia extendida')
    expect(text).toContain('D está dominada')
  })

  it('dice que una estrategia domina cuando cuesta menos y rinde más', () => {
    const cea = analyzeCea(
      [
        { id: 'a', nodeId: 'a', name: 'A', cost: 50, effect: 2, payoffs: { cost: 50, effect: 2 } },
        { id: 'b', nodeId: 'b', name: 'B', cost: 80, effect: 1, payoffs: { cost: 80, effect: 1 } },
      ],
      { wtp: 1000, decisionRule: 'nmb', referenceStrategyId: 'b' },
    )
    const reading = readCea(cea)
    expect(reading.tone).toBe('dominant')
    const text = readingSentence(reading, parts, 'es')
    expect(text).toContain('A domina a las demás')
    expect(text).not.toContain('está dominada')
    expect(readingSentence(reading, parts, 'en')).toContain('dominates the others')
  })
})
