import type { CeaResult } from './cea'
import { costId, effectId } from './payoffs'
import { resolveProbabilities } from './probabilities'
import { applyDefinitions, compileScope, readPayoffs } from './scope'
import type { RollbackResult } from './tree'
import type { HealthModel, TreeNode } from './types'

export interface CalcStep {
  label: string
  /** Resolved probability. Null on a decision branch. */
  probability: number | null
  cost: number
  effect: number
  icer: number | null
  optimal: boolean
  dominated: boolean
}

export interface NodeCalc {
  cost: number
  effect: number
  pathProbability: number
  terminal: boolean
  decision: boolean
  /** Sibling chance probabilities do not add up to 1 and none uses "#". */
  sumWarning: boolean
  /** RCEI of the chosen strategy, only on a decision node. */
  icer: number | null
  steps: CalcStep[]
}

export interface BranchCalc {
  probability: number | null
  optimal: boolean
  dominated: boolean
  icer: number | null
}

export interface RollbackView {
  nodes: Record<string, NodeCalc>
  branches: Record<string, BranchCalc>
}

/** Explains the rollback already computed by the engine: path probabilities, the weighted sum, and dominance. */
export function rollbackView(model: HealthModel, roll: RollbackResult, cea: CeaResult): RollbackView {
  const view: RollbackView = { nodes: {}, branches: {} }
  const scope = compileScope(model)
  const cost = costId(model.payoffs)
  const effect = effectId(model.payoffs)
  const byStrategy = new Map(cea.strategies.map((row) => [row.id, row]))
  const walk = (node: TreeNode, parent: ReturnType<typeof applyDefinitions>, path: number) => {
    const local = applyDefinitions(node.definitions, parent)
    const pay = roll.nodePayoffs[node.id]
    const steps: CalcStep[] = []
    let sumWarning = false
    let icer: number | null = null
    if (node.type === 'chance' && node.branches.length > 0) {
      try {
        const resolved = resolveProbabilities(node.branches.map((branch) => branch.probability), local.eval)
        const sum = resolved.probs.reduce((acc, value) => acc + value, 0)
        sumWarning = !resolved.usedComplement && Math.abs(sum - 1) > 1e-6
        node.branches.forEach((branch, index) => {
          const probability = resolved.probs[index] ?? 0
          const branchPay = readPayoffs(branch.payoffs, [cost, effect], local.eval)
          const child = roll.nodePayoffs[branch.child.id]
          steps.push({
            label: branch.label || branch.child.name,
            probability,
            cost: (branchPay[cost] ?? 0) + (child?.[cost] ?? 0),
            effect: (branchPay[effect] ?? 0) + (child?.[effect] ?? 0),
            icer: null,
            optimal: false,
            dominated: false,
          })
          view.branches[branch.id] = { probability, optimal: false, dominated: false, icer: null }
          walk(branch.child, local, path * probability)
        })
      } catch {
        sumWarning = false
      }
    } else if (node.type === 'decision') {
      const chosen = roll.chosenBranch[node.id]
      for (const branch of node.branches) {
        const strategy = byStrategy.get(branch.id)
        const dominated = strategy?.status === 'strong' || strategy?.status === 'extended'
        const branchIcer = strategy?.icer ?? null
        const optimal = branch.id === chosen
        if (optimal) icer = branchIcer
        const child = roll.nodePayoffs[branch.child.id]
        steps.push({
          label: branch.label || branch.child.name,
          probability: null,
          cost: child?.[cost] ?? 0,
          effect: child?.[effect] ?? 0,
          icer: branchIcer,
          optimal,
          dominated,
        })
        view.branches[branch.id] = { probability: null, optimal, dominated, icer: branchIcer }
        walk(branch.child, local, path)
      }
    } else {
      for (const branch of node.branches) {
        view.branches[branch.id] = { probability: null, optimal: false, dominated: false, icer: null }
        walk(branch.child, local, path)
      }
    }
    view.nodes[node.id] = {
      cost: pay?.[cost] ?? 0,
      effect: pay?.[effect] ?? 0,
      pathProbability: path,
      terminal: node.type === 'terminal',
      decision: node.type === 'decision',
      sumWarning,
      icer,
      steps,
    }
  }
  walk(model.tree, scope, 1)
  return view
}
