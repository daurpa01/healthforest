import type { Branch, GraphStyle, TreeNode } from '../engine/types'

export interface Placed {
  node: TreeNode
  x: number
  y: number
  leaf: boolean
}

export interface LaidEdge {
  id: string
  branch: Branch
  parentType: TreeNode['type']
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface Layout {
  nodes: Placed[]
  edges: LaidEdge[]
  width: number
  height: number
}

/** Half-size of a node symbol at nodeScale 1. About 60% of the previous 24px mark. */
export const NODE_RADIUS = 14

export function layoutTree(
  tree: TreeNode,
  graph: Pick<GraphStyle, 'rankSpacing' | 'nodeSpacing' | 'alignTerminals' | 'nodeScale' | 'fontSize' | 'show'>,
  collapsed: Set<string> = new Set(),
  shift?: { id: string; dx: number; dy: number },
): Layout {
  const gapX = graph.rankSpacing
  const gapY = graph.nodeSpacing + (graph.show.nodeNames ? 36 : 8) + (graph.show.expectedValue ? 18 : 0) + (graph.show.payoffs ? 28 : 0)
  const measure = (node: TreeNode): number => {
    if (collapsed.has(node.id) || node.branches.length === 0) return 1
    return Math.max(1, node.branches.reduce((sum, branch) => sum + measure(branch.child), 0))
  }
  const auto = new Map<string, { x: number; y: number; leaf: boolean; node: TreeNode }>()
  let maxDepth = 0
  const walk = (node: TreeNode, top: number, depth: number) => {
    const height = measure(node)
    const leaf = collapsed.has(node.id) || node.branches.length === 0
    maxDepth = Math.max(maxDepth, depth)
    auto.set(node.id, { node, x: depth * gapX, y: (top + height / 2) * gapY, leaf })
    if (leaf) return
    let cursor = top
    for (const branch of node.branches) {
      walk(branch.child, cursor, depth + 1)
      cursor += measure(branch.child)
    }
  }
  walk(tree, 0, 0)
  if (graph.alignTerminals) {
    for (const item of auto.values()) if (item.leaf && item.node.x == null) item.x = maxDepth * gapX
  }
  const minX = Math.min(...[...auto.values()].map((item) => item.x)) - 80
  const minY = Math.min(...[...auto.values()].map((item) => item.y)) - 64
  const tidy = new Map<string, { x: number; y: number }>()
  for (const [id, item] of auto) tidy.set(id, { x: item.x - minX, y: item.y - minY })

  const parent = new Map<string, string>()
  const linkParent = (node: TreeNode) => {
    for (const branch of node.branches) {
      parent.set(branch.child.id, node.id)
      linkParent(branch.child)
    }
  }
  linkParent(tree)

  const manual = (node: TreeNode) => (node.x != null && node.y != null ? { x: node.x, y: node.y } : undefined)
  const resolved = new Map<string, { x: number; y: number }>()
  const placeOf = (node: TreeNode): { x: number; y: number } => {
    const known = resolved.get(node.id)
    if (known) return known
    const pinned = manual(node)
    if (pinned) {
      resolved.set(node.id, pinned)
      return pinned
    }
    let cursor: string | undefined = parent.get(node.id)
    while (cursor) {
      const ancestor = auto.get(cursor)?.node
      const pinnedAncestor = ancestor ? manual(ancestor) : undefined
      if (pinnedAncestor) {
        const from = tidy.get(cursor)!
        const mine = tidy.get(node.id)!
        const at = { x: pinnedAncestor.x + mine.x - from.x, y: pinnedAncestor.y + mine.y - from.y }
        resolved.set(node.id, at)
        return at
      }
      cursor = parent.get(cursor)
    }
    const at = tidy.get(node.id)!
    resolved.set(node.id, at)
    return at
  }

  const nodes: Placed[] = [...auto.values()].map((item) => {
    const at = placeOf(item.node)
    return { node: item.node, x: at.x, y: at.y, leaf: item.leaf }
  })
  separate(nodes, graph.nodeSpacing)
  separateSiblingBands(tree, nodes, collapsed, graph)

  if (shift && (shift.dx !== 0 || shift.dy !== 0)) {
    const ids = new Set<string>()
    const mark = (node: TreeNode, on: boolean) => {
      const here = on || node.id === shift.id
      if (here) ids.add(node.id)
      if (!collapsed.has(node.id)) for (const branch of node.branches) mark(branch.child, here)
    }
    mark(tree, false)
    for (const item of nodes) if (ids.has(item.node.id)) {
      item.x += shift.dx
      item.y += shift.dy
    }
  }

  const byId = new Map(nodes.map((item) => [item.node.id, item]))
  const edges: LaidEdge[] = []
  const pad = NODE_RADIUS * graph.nodeScale + 4
  const link = (node: TreeNode) => {
    if (collapsed.has(node.id)) return
    const from = byId.get(node.id)
    if (!from) return
    for (const branch of node.branches) {
      const to = byId.get(branch.child.id)
      if (to) {
        edges.push({
          id: branch.id,
          branch,
          parentType: node.type,
          x1: from.x + pad,
          y1: from.y,
          x2: to.x - pad,
          y2: to.y,
        })
      }
      link(branch.child)
    }
  }
  link(tree)
  const maxX = Math.max(...nodes.map((item) => item.x)) + 220
  const maxY = Math.max(...nodes.map((item) => item.y)) + 80
  return { nodes, edges, width: Math.max(240, maxX), height: Math.max(180, maxY) }
}

/** Vertical room a node needs for its symbol, its name above, and the expected value below. */
export function nodeBand(item: Placed, graph: Pick<GraphStyle, 'nodeScale' | 'fontSize' | 'show'>): { top: number; bottom: number } {
  const s = NODE_RADIUS * graph.nodeScale
  const above = graph.show.nodeNames ? graph.fontSize + 12 : 6
  const below = graph.show.expectedValue ? graph.fontSize + 18 : 8
  return { top: item.y - s - above, bottom: item.y + s + below }
}

/** After the tidy pass, push a sibling subtree down if its labels would sit on the previous sibling. */
function separateSiblingBands(
  tree: TreeNode,
  nodes: Placed[],
  collapsed: Set<string>,
  graph: Pick<GraphStyle, 'nodeScale' | 'fontSize' | 'show'>,
) {
  const byId = new Map(nodes.map((item) => [item.node.id, item]))
  const members = (node: TreeNode, acc: Placed[] = []): Placed[] => {
    const self = byId.get(node.id)
    if (self) acc.push(self)
    if (!collapsed.has(node.id)) for (const branch of node.branches) members(branch.child, acc)
    return acc
  }
  const walk = (node: TreeNode) => {
    if (collapsed.has(node.id)) return
    for (const branch of node.branches) walk(branch.child)
    let floor = Number.NEGATIVE_INFINITY
    for (const branch of node.branches) {
      const group = members(branch.child)
      if (!group.length) continue
      const top = Math.min(...group.map((item) => nodeBand(item, graph).top))
      if (top < floor) {
        const dy = floor - top
        for (const item of group) {
          if (item.node.x != null && item.node.y != null) continue
          item.y += dy
        }
      }
      const bottom = Math.max(...group.map((item) => nodeBand(item, graph).bottom))
      floor = bottom + 14
    }
  }
  walk(tree)
}

/** Push tidy-placed nodes down until their symbols no longer sit on each other. */
function separate(nodes: Placed[], spacing: number) {
  const minY = Math.max(52, spacing * 0.62)
  const minX = NODE_RADIUS * 2 + 8
  for (let pass = 0; pass < 8; pass++) {
    let moved = false
    const ordered = [...nodes].sort((a, b) => a.y - b.y || a.x - b.x)
    for (let i = 0; i < ordered.length; i++) {
      for (let j = i + 1; j < ordered.length; j++) {
        const a = ordered[i]
        const b = ordered[j]
        if (Math.abs(a.x - b.x) >= minX || Math.abs(a.y - b.y) >= minY) continue
        if (a.node.x != null && b.node.x != null) continue
        const target = a.node.x == null ? a : b
        const other = target === a ? b : a
        target.y = other.y + minY
        moved = true
      }
    }
    if (!moved) break
  }
}

export function edgePath(style: 'curve' | 'orthogonal', x1: number, y1: number, x2: number, y2: number): string {
  const lane = x1 + Math.max(28, Math.min(64, (x2 - x1) * 0.28))
  if (style === 'orthogonal') return `M ${x1} ${y1} L ${lane} ${y1} L ${lane} ${y2} L ${x2} ${y2}`
  if (Math.abs(y2 - y1) > 80) return `M ${x1} ${y1} C ${lane} ${y1}, ${lane} ${y2}, ${x2} ${y2}`
  const dx = Math.max(24, (x2 - x1) * 0.46)
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
}

export function edgePoint(style: 'curve' | 'orthogonal', x1: number, y1: number, x2: number, y2: number): { x: number; y: number } {
  const lane = x1 + Math.max(28, Math.min(64, (x2 - x1) * 0.28))
  if (style === 'orthogonal' || Math.abs(y2 - y1) > 80) return { x: lane + (x2 - lane) * 0.45, y: y2 }
  const dx = Math.max(24, (x2 - x1) * 0.46)
  const t = 0.5
  const c1x = x1 + dx
  const c2x = x2 - dx
  const u = 1 - t
  return {
    x: u ** 3 * x1 + 3 * u ** 2 * t * c1x + 3 * u * t ** 2 * c2x + t ** 3 * x2,
    y: u ** 3 * y1 + 3 * u ** 2 * t * y1 + 3 * u * t ** 2 * y2 + t ** 3 * y2,
  }
}
