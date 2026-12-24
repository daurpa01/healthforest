import { describe, expect, it } from 'vitest'
import { themeGraph } from './defaults'
import { layoutTree, edgePath, nodeBand, NODE_RADIUS } from './layout'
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

  it('no superpone dos estrategias grandes consecutivas', () => {
    const fat = (prefix: string, count: number): TreeNode => ({
      id: prefix,
      type: 'chance',
      name: prefix,
      payoffs: { cost: '0', effect: '0' },
      branches: Array.from({ length: count }, (_, index) => ({
        id: `${prefix}-b${index}`,
        label: `r${index}`,
        probability: String(1 / count),
        payoffs: { cost: '0', effect: '0' },
        child: { id: `${prefix}-t${index}`, type: 'terminal', name: `Resultado ${prefix} ${index}`, payoffs: { cost: '10', effect: '1' }, branches: [] },
      })),
    })
    const tree: TreeNode = {
      id: 'root',
      type: 'decision',
      name: 'Elección',
      payoffs: { cost: '0', effect: '0' },
      branches: [
        { id: 'sa', label: 'A', probability: '1', payoffs: { cost: '0', effect: '0' }, child: fat('A', 12) },
        { id: 'sb', label: 'B', probability: '1', payoffs: { cost: '0', effect: '0' }, child: fat('B', 12) },
      ],
    }
    const graph = themeGraph('light')
    const nodes = layoutTree(tree, graph).nodes
    const bandOf = (id: string) => {
      const group = nodes.filter((item) => item.node.id === id || item.node.id.startsWith(`${id}-`))
      return {
        top: Math.min(...group.map((item) => nodeBand(item, graph).top)),
        bottom: Math.max(...group.map((item) => nodeBand(item, graph).bottom)),
      }
    }
    const a = bandOf('A')
    const b = bandOf('B')
    expect(a.bottom).toBeLessThan(b.top)
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const left = nodeBand(nodes[i], graph)
        const right = nodeBand(nodes[j], graph)
        const overlapY = left.top < right.bottom && right.top < left.bottom
        const overlapX = Math.abs(nodes[i].x - nodes[j].x) < 160
        expect(overlapY && overlapX).toBe(false)
      }
    }
  })

  it('dibuja ángulos rectos, sin curva', () => {
    expect(edgePath('orthogonal', 0, 0, 100, 40)).not.toContain('C ')
    expect(edgePath('curve', 0, 0, 80, 4)).toContain('C ')
  })
})
