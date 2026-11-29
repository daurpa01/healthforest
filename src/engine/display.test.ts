import { describe, expect, it } from 'vitest'
import { analyzeCea } from './cea'
import { rollbackView } from './display'
import { rollback } from './tree'
import { decisionExample } from '../model/examples'
import { updateBranch } from '../model/treeops'

describe('roll back', () => {
  const model = decisionExample()
  const roll = rollback(model)
  const view = rollbackView(model, roll, analyzeCea(roll.strategies, model.preferences))

  it('usa # como complemento y deja la probabilidad del camino en el terminal', () => {
    expect(view.branches.std_no.probability).toBeCloseTo(0.4)
    expect(view.nodes.t_std_ok.pathProbability).toBeCloseTo(0.6)
    expect(view.nodes.t_std_no.pathProbability).toBeCloseTo(0.4)
    expect(view.nodes.ch_std.sumWarning).toBe(false)
  })

  it('explica el costo esperado como la suma ponderada', () => {
    const steps = view.nodes.ch_std.steps
    expect(steps[0].probability! * steps[0].cost + steps[1].probability! * steps[1].cost).toBeCloseTo(view.nodes.ch_std.cost)
    expect(steps[0].probability).toBeCloseTo(0.6)
    expect(steps[0].cost).toBeCloseTo(1200)
  })

  it('marca la rama óptima, la dominada y el RCEI en la decisión', () => {
    expect(view.branches.std.optimal).toBe(true)
    expect(view.branches.bad.dominated).toBe(true)
    expect(view.branches.std.icer).toBeCloseTo(5000)
    expect(view.nodes.root.icer).toBeCloseTo(5000)
  })

  it('avisa cuando las probabilidades hermanas no suman 1', () => {
    const tree = updateBranch(updateBranch(model.tree, 'std_ok', { probability: '0.2' }), 'std_no', { probability: '0.2' })
    const broken = { ...model, tree }
    const brokenRoll = rollback(broken)
    const brokenView = rollbackView(broken, brokenRoll, analyzeCea(brokenRoll.strategies, broken.preferences))
    expect(brokenView.nodes.ch_std.sumWarning).toBe(true)
  })
})