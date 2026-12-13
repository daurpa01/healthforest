import { describe, expect, it } from 'vitest'
import { themeGraph } from './defaults'
import { layoutTree, edgePath, NODE_RADIUS } from './layout'
import { addBranch, clearLayout, moveSubtree, setNodeType } from './treeops'
import { decisionExample } from './examples'
import type { TreeNode } from '../engine/types'

function centers(tree: TreeNode) {
  return layoutTree(tree, themeGraph('light')).nodes
}

describe('editor del árbol', () => {
  it('cambia el tipo y prepara Markov', () => {
    const tree = decisionExample().tree
    const chance = tree.branches[1].child
    const asTerminal = setNodeType(tree, chance.id, 'terminal')
    const terminal = asTerminal.branches[1].child
    expect(terminal.type).toBe('terminal')
    expect(terminal.branches).toHaveLength(0)
    const asMarkov = setNodeType(tree, chance.id, 'markov')
    const markov = asMarkov.branches[1].child
    expect(markov.type).toBe('markov')
    expect(markov.markov?.states.length).toBeGreaterThan(1)
    expect(markov.branches.length).toBe(chance.branches.length)
  })

  it('separa los símbolos y no los superpone', () => {
    const nodes = centers(decisionExample().tree)
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = Math.abs(nodes[i].x - nodes[j].x)
        const dy = Math.abs(nodes[i].y - nodes[j].y)
        const hit = dx < NODE_RADIUS * 2 && dy < NODE_RADIUS * 2
        expect(hit).toBe(false)
      }
    }
  })

  it('arrastra un nodo con su subárbol y lo recuerda', () => {
    const tree = decisionExample().tree
    const laid = centers(tree)
    const at = new Map(laid.map((item) => [item.node.id, { x: item.x, y: item.y }]))
    const chance = tree.branches[1].child
    const moved = moveSubtree(tree, chance.id, 40, -25, at)
    const again = centers(moved)
    const parent = again.find((item) => item.node.id === chance.id)!
    const child = again.find((item) => item.node.id === chance.branches[0].child.id)!
    expect(parent.x).toBeCloseTo(at.get(chance.id)!.x + 40)
    expect(parent.y).toBeCloseTo(at.get(chance.id)!.y - 25)
    expect(child.x).toBeCloseTo(at.get(child.node.id)!.x + 40)
    expect(child.y).toBeCloseTo(at.get(child.node.id)!.y - 25)
    expect(clearLayout(moved).branches[1].child.x).toBeUndefined()
  })

  it('coloca una rama nueva sin tapar al padre', () => {
    const source = decisionExample().tree
    const tree = addBranch(source, source.branches[1].child.id, 'terminal', 'Extra')
    const nodes = centers(tree)
    const extra = nodes.find((item) => item.node.name === 'Extra')!
    const parent = nodes.find((item) => item.node.id === tree.branches[1].child.id)!
    expect(Math.hypot(extra.x - parent.x, extra.y - parent.y)).toBeGreaterThan(NODE_RADIUS * 2)
  })

  it('dibuja ángulos rectos, sin curva', () => {
    expect(edgePath('orthogonal', 0, 0, 100, 40)).not.toContain('C ')
    expect(edgePath('curve', 0, 0, 80, 4)).toContain('C ')
  })
})
