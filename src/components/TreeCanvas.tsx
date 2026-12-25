import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { GraphStyle, PayoffMap, TreeNode } from '../engine/types'
import type { RollbackView } from '../engine/display'
import { formatIcer, formatMoney, formatNum } from '../format'
import type { Lang } from '../format'
import { t } from '../i18n'
import { NODE_RADIUS, edgePath, edgePoint, layoutTree, type Layout } from '../model/layout'
import { addBranch, clearLayout, findNode, incoming, moveSubtree, removeBranch, setNodeType, updateBranch, updateNode } from '../model/treeops'

export function TreeCanvas({
  tree,
  graph,
  nodePayoffs,
  optimal,
  selectedNode,
  selectedBranch,
  collapsed,
  onSelectNode,
  onSelectBranch,
  onToggle,
  onEdit,
  onOpenView,
  onGraph,
  rollback,
  lang,
  symbol,
  decimals,
}: {
  tree: TreeNode
  graph: GraphStyle
  nodePayoffs: Record<string, PayoffMap>
  optimal: Set<string>
  selectedNode?: string
  selectedBranch?: string
  collapsed: Set<string>
  onSelectNode: (id: string) => void
  onSelectBranch: (branchId: string, parentId: string) => void
  onToggle: (id: string) => void
  onEdit: (next: TreeNode) => void
  onOpenView: (view: 'markov' | 'psa') => void
  onGraph: (patch: Partial<GraphStyle>) => void
  rollback: RollbackView | null
  lang: Lang
  symbol: string
  decimals: number
}) {
  const host = useRef<HTMLDivElement>(null)
  const [cam, setCam] = useState({ x: 48, y: 48, k: 1 })
  const [size, setSize] = useState({ w: 1100, h: 720 })
  const pan = useRef<{ px: number; py: number; x: number; y: number } | null>(null)
  const nodeDrag = useRef<{ id: string; sx: number; sy: number; moved: boolean } | null>(null)
  const [moving, setMoving] = useState<{ id: string; dx: number; dy: number } | null>(null)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; add: boolean } | null>(null)
  const [showRoll, setShowRoll] = useState(false)
  const [calcId, setCalcId] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const base = useMemo(() => layoutTree(tree, graph, collapsed), [tree, graph, collapsed])
  const layout = useMemo(() => (moving ? layoutTree(tree, graph, collapsed, moving) : base), [tree, graph, collapsed, moving, base])
  const shape = useMemo(() => signature(tree), [tree])
  const edgeStyle = graph.edgeStyle === 'orthogonal' ? 'orthogonal' : 'curve'

  useEffect(() => {
    const handle = window.requestAnimationFrame(() => {
      const rect = host.current?.getBoundingClientRect()
      if (!rect || rect.width < 80) return
      const fitK = Math.min((rect.width - 120) / Math.max(layout.width, 1), (rect.height - 100) / Math.max(layout.height, 1), 1.15)
      if (fitK < 0.55 && optimal.size > 0) focusOptimal()
      else fit()
    })
    return () => window.cancelAnimationFrame(handle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape, optimal.size])

  function zoomBy(factor: number) {
    const rect = host.current?.getBoundingClientRect()
    const px = (rect?.width ?? size.w) / 2
    const py = (rect?.height ?? size.h) / 2
    setCam((current) => {
      const next = Math.min(2.6, Math.max(0.25, current.k * factor))
      const wx = (px - current.x) / current.k
      const wy = (py - current.y) / current.k
      return { k: next, x: px - wx * next, y: py - wy * next }
    })
  }

  function frame(box: { minX: number; minY: number; maxX: number; maxY: number }, pinStart: boolean) {
    const rect = host.current?.getBoundingClientRect()
    if (!rect || rect.width < 80 || rect.height < 80) return
    const w = Math.max(120, box.maxX - box.minX)
    const h = Math.max(120, box.maxY - box.minY)
    const fitK = Math.min((rect.width - 80) / w, (rect.height - 80) / h, 1.25)
    const k = pinStart ? Math.min(1.15, Math.max(fitK, 0.72)) : Math.max(0.28, fitK)
    const boxW = w * k
    const x = pinStart && boxW > rect.width - 48 ? 40 - box.minX * k : (rect.width - boxW) / 2 - box.minX * k
    const y = (rect.height - h * k) / 2 - box.minY * k
    setCam({ k, x, y })
  }

  function fit() {
    frame({ minX: 0, minY: 0, maxX: layout.width, maxY: layout.height }, false)
  }

  function focusOptimal() {
    const edges = layout.edges.filter((edge) => optimal.has(edge.id))
    if (!edges.length) {
      fit()
      return
    }
    const xs = edges.flatMap((edge) => [edge.x1, edge.x2])
    const ys = edges.flatMap((edge) => [edge.y1, edge.y2])
    const pad = 64
    frame(
      { minX: Math.min(...xs) - pad, maxX: Math.max(...xs) + pad, minY: Math.min(...ys) - pad, maxY: Math.max(...ys) + pad },
      true,
    )
  }

  useEffect(() => {
    const el = host.current
    if (!el) return
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    watch.observe(el)
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      const px = event.clientX - rect.left
      const py = event.clientY - rect.top
      const factor = event.ctrlKey ? Math.exp(-event.deltaY * 0.01) : event.deltaY < 0 ? 1.08 : 0.92
      setCam((current) => {
        const next = Math.min(2.6, Math.max(0.25, current.k * factor))
        const wx = (px - current.x) / current.k
        const wy = (py - current.y) / current.k
        return { k: next, x: px - wx * next, y: py - wy * next }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      watch.disconnect()
      el.removeEventListener('wheel', onWheel)
    }
  }, [])

  function openMenu(id: string, clientX: number, clientY: number, add = false) {
    const rect = host.current?.getBoundingClientRect()
    if (!rect) return
    const height = add ? 220 : 420
    let top = clientY - rect.top + 8
    if (top + height > rect.height - 8) top = Math.max(8, clientY - rect.top - height)
    setMenu({ id, x: Math.min(rect.width - 250, Math.max(8, clientX - rect.left + 12)), y: Math.max(8, top), add })
  }

  function beginNode(id: string, event: ReactPointerEvent) {
    if (event.button !== 0) return
    event.stopPropagation()
    ;(event.currentTarget as Element).setPointerCapture(event.pointerId)
    nodeDrag.current = { id, sx: event.clientX, sy: event.clientY, moved: false }
  }

  function moveNode(event: ReactPointerEvent) {
    const current = nodeDrag.current
    if (!current) return
    let dx = (event.clientX - current.sx) / cam.k
    let dy = (event.clientY - current.sy) / cam.k
    if (Math.hypot(event.clientX - current.sx, event.clientY - current.sy) > 3) current.moved = true
    if (!current.moved) return
    if (graph.snap) {
      const origin = base.nodes.find((item) => item.node.id === current.id)
      if (origin) {
        dx = Math.round((origin.x + dx) / 16) * 16 - origin.x
        dy = Math.round((origin.y + dy) / 16) * 16 - origin.y
      }
    }
    setMoving({ id: current.id, dx, dy })
  }

  function endNode(event: ReactPointerEvent) {
    const current = nodeDrag.current
    nodeDrag.current = null
    if (!current) return
    if (!current.moved) {
      setMoving(null)
      onSelectNode(current.id)
      openMenu(current.id, event.clientX, event.clientY)
      return
    }
    const dx = moving?.id === current.id ? moving.dx : 0
    const dy = moving?.id === current.id ? moving.dy : 0
    const at = new Map(base.nodes.map((item) => [item.node.id, { x: item.x, y: item.y }]))
    setMoving(null)
    onEdit(moveSubtree(tree, current.id, dx, dy, at))
  }

  const pub = graph.theme === 'publication'
  const menuNode = menu ? findNode(tree, menu.id) : undefined
  return (
    <div
      className="stage"
      ref={host}
      onPointerDown={(event) => {
        if ((event.target as Element).closest('[data-hit], .node-menu, .canvas-tools, .calc-panel, .legend, .minimap, button, input, select, textarea, a')) return
        setMenu(null)
        setCalcId(null)
        pan.current = { px: event.clientX, py: event.clientY, x: cam.x, y: cam.y }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (!pan.current) return
        setCam((current) => ({
          ...current,
          x: pan.current!.x + event.clientX - pan.current!.px,
          y: pan.current!.y + event.clientY - pan.current!.py,
        }))
      }}
      onPointerUp={() => {
        pan.current = null
      }}
    >
      <div className="canvas-tools">
        <button className="btn btn-tiny" onClick={() => zoomBy(1.15)}>{t(lang, 'zoomIn')}</button>
        <button className="btn btn-tiny" onClick={() => zoomBy(1 / 1.15)}>{t(lang, 'zoomOut')}</button>
        <button className="btn btn-tiny" onClick={fit}>{t(lang, 'fit')}</button>
        <button className="btn btn-tiny" onClick={focusOptimal} disabled={optimal.size === 0}>{t(lang, 'focusPath')}</button>
        <button className="btn btn-tiny" onClick={() => onEdit(clearLayout(tree))}>{t(lang, 'autoLayout')}</button>
        <button className="btn btn-tiny" onClick={() => onGraph({ edgeStyle: edgeStyle === 'curve' ? 'orthogonal' : 'curve' })}>
          {edgeStyle === 'curve' ? t(lang, 'edgeCurve') : t(lang, 'edgeOrtho')}
        </button>
        <button className={`btn btn-tiny${graph.snap ? ' on' : ''}`} onClick={() => onGraph({ snap: !graph.snap })}>{t(lang, 'snapGrid')}</button>
        <button className={`btn btn-tiny${showRoll ? ' on' : ''}`} onClick={() => { setShowRoll((value) => !value); setCalcId(null) }}>{showRoll ? t(lang, 'rollbackHide') : t(lang, 'rollbackShow')}</button>
      </div>
      {!menu && !selectedNode && tree.branches.length === 0 && <div className="empty-hint">{t(lang, 'emptyTreeHint')}</div>}
      <svg id="tree-svg" className="tree-svg" viewBox={`0 0 ${size.w} ${size.h}`} width={size.w} height={size.h}>
        <g transform={`translate(${cam.x} ${cam.y}) scale(${cam.k})`}>
          {layout.edges.map((edge) => {
            const info = showRoll ? rollback?.branches[edge.id] : undefined
            const chosen = Boolean(info?.optimal || (!showRoll && optimal.has(edge.id)))
            const faded = Boolean(showRoll && edge.parentType === 'decision' && info && !info.optimal)
            const path = edgePath(edgeStyle, edge.x1, edge.y1, edge.x2, edge.y2)
            const mid = edgePoint(edgeStyle, edge.x1, edge.y1, edge.x2, edge.y2)
            const selected = selectedBranch === edge.id
            const sameName = edge.branch.label === edge.branch.child.name
            return (
              <g key={edge.id}>
                {chosen && <path d={path} fill="none" stroke={graph.colors.optimal} strokeWidth="5" opacity="0.22" />}
                <path d={path} fill="none" stroke={info?.dominated ? '#8d3b2c' : chosen ? graph.colors.optimal : graph.colors.line} strokeWidth={chosen ? 1.8 : 1.25} strokeDasharray={faded ? '5 4' : undefined} opacity={faded ? 0.75 : 1} />
                <path d={path} fill="none" stroke="transparent" strokeWidth="14" data-hit="1" style={{ cursor: 'pointer' }} onClick={() => onSelectBranch(edge.id, edgeParent(layout, edge))} />
                {graph.show.probability && edge.parentType === 'chance' && (
                  <text
                    x={mid.x}
                    y={mid.y - 4}
                    textAnchor="middle"
                    fontSize={graph.fontSize - 2}
                    fontFamily={graph.fontFamily}
                    fill={selected ? graph.colors.optimal : graph.colors.text}
                    data-hit="1"
                    style={{ cursor: 'pointer', textDecoration: 'underline', textDecorationStyle: 'dotted' }}
                    onClick={() => onSelectBranch(edge.id, edgeParent(layout, edge))}
                  >
                    {edge.branch.probability}
                  </text>
                )}
                {showRoll && info?.optimal && (
                  <text x={mid.x - 36} y={mid.y - 28} textAnchor="middle" fontSize="11" fontFamily={graph.fontFamily} fill={graph.colors.optimal}>Rama óptima</text>
                )}
                {showRoll && info?.dominated && (
                  <text x={mid.x - 36} y={mid.y - 28} textAnchor="middle" fontSize="11" fontFamily={graph.fontFamily} fill="#8d3b2c">Dominada</text>
                )}
                {showRoll && info?.icer != null && (
                  <text x={mid.x - 36} y={mid.y - 14} textAnchor="middle" fontSize="11" fontFamily={graph.fontFamily} fill={graph.colors.text}>RCEI {formatIcer(info.icer, symbol, decimals, lang)}</text>
                )}
                {!showRoll && graph.show.nodeNames && edge.branch.label && !sameName && (
                  <text x={mid.x} y={mid.y + 12} textAnchor="middle" fontSize={graph.fontSize - 1} fontFamily={graph.fontFamily} fill={graph.colors.muted}>
                    {edge.branch.label}
                  </text>
                )}
              </g>
            )
          })}
          {layout.nodes.map((item) => (
            <NodeGlyph
              key={item.node.id}
              item={item}
              graph={graph}
              selected={selectedNode === item.node.id}
              collapsed={collapsed.has(item.node.id)}
              pay={showRoll ? undefined : nodePayoffs[item.node.id]}
              hover={hover === item.node.id}
              lang={lang}
              symbol={symbol}
              decimals={decimals}
              pub={pub}
              onHover={setHover}
              onToggle={() => onToggle(item.node.id)}
              onPointerDown={(event) => beginNode(item.node.id, event)}
              onPointerMove={moveNode}
              onPointerUp={endNode}
              onContext={(event) => {
                event.preventDefault()
                event.stopPropagation()
                onSelectNode(item.node.id)
                openMenu(item.node.id, event.clientX, event.clientY)
              }}
              onAdd={(event) => {
                event.stopPropagation()
                onSelectNode(item.node.id)
                openMenu(item.node.id, event.clientX, event.clientY, true)
              }}
              onMore={(event) => {
                event.stopPropagation()
                onSelectNode(item.node.id)
                openMenu(item.node.id, event.clientX, event.clientY)
              }}
            />
          ))}
          {showRoll && rollback && layout.nodes.map((item) => {
            const calc = rollback.nodes[item.node.id]
            if (!calc) return null
            return (
              <g key={`${item.node.id}-roll`} data-hit="1" onPointerDown={(event) => event.stopPropagation()}>
                <text x={item.x} y={item.y + 28} textAnchor="middle" fontSize="11" fontFamily={graph.fontFamily} fill={graph.colors.text}>Costo esperado {formatMoney(calc.cost, symbol, decimals, lang)}</text>
                <text x={item.x} y={item.y + 42} textAnchor="middle" fontSize="11" fontFamily={graph.fontFamily} fill={graph.colors.text}>Efecto esperado {formatNum(calc.effect, decimals, lang)}</text>
                {calc.terminal && (
                  <text x={item.x} y={item.y + 56} textAnchor="middle" fontSize="11" fontFamily={graph.fontFamily} fill={graph.colors.muted}>Probabilidad acumulada {formatNum(calc.pathProbability, 2, lang)}</text>
                )}
                {calc.decision && (
                  <text x={item.x} y={item.y + 56} textAnchor="middle" fontSize="11" fontFamily={graph.fontFamily} fill={graph.colors.optimal}>RCEI {formatIcer(calc.icer, symbol, decimals, lang)}</text>
                )}
                {calc.sumWarning && (
                  <text x={item.x} y={item.y + 70} textAnchor="middle" fontSize="11" fontFamily={graph.fontFamily} fill="#8d3b2c">Las probabilidades no suman 1</text>
                )}
                <text
                  x={item.x}
                  y={item.y + (calc.sumWarning ? 84 : 70)}
                  textAnchor="middle"
                  fontSize="11"
                  fontFamily={graph.fontFamily}
                  fill={graph.colors.optimal}
                  style={{ cursor: 'pointer' }}
                  onClick={(event) => { event.stopPropagation(); setCalcId(item.node.id) }}
                >
                  Ver cálculo
                </text>
              </g>
            )
          })}
        </g>
      </svg>
      <Minimap layout={layout} cam={cam} host={host.current} edgeStyle={edgeStyle} onJump={(x, y) => setCam((current) => ({ ...current, x, y }))} />
      {showRoll && calcId && rollback?.nodes[calcId] && (
        <div className="node-menu calc-panel" onPointerDown={(event) => event.stopPropagation()}>
          <strong>Ver cálculo</strong>
          {rollback.nodes[calcId].steps.map((step, index) => (
            <p key={`${step.label}-${index}`} className="menu-note">
              {step.probability == null
                ? `${step.label}: ${formatMoney(step.cost, symbol, decimals, lang)} · ${formatNum(step.effect, decimals, lang)}${step.optimal ? ' · Rama óptima' : ''}${step.dominated ? ' · Dominada' : ''}${step.icer != null ? ` · RCEI ${formatIcer(step.icer, symbol, decimals, lang)}` : ''}`
                : `${step.label}: ${formatNum(step.probability, 2, lang)} × ${formatMoney(step.cost, symbol, decimals, lang)} = ${formatMoney(step.probability * step.cost, symbol, decimals, lang)} · efecto ${formatNum(step.probability * step.effect, decimals, lang)}`}
            </p>
          ))}
          <p className="menu-note">Costo esperado {formatMoney(rollback.nodes[calcId].cost, symbol, decimals, lang)} · Efecto esperado {formatNum(rollback.nodes[calcId].effect, decimals, lang)}</p>
          {rollback.nodes[calcId].sumWarning && <p className="menu-note warn">Las probabilidades no suman 1</p>}
        </div>
      )}
      {menu && menuNode && (
        <NodeMenu
          node={menuNode}
          tree={tree}
          lang={lang}
          x={menu.x}
          y={menu.y}
          ask={menu.add}
          onEdit={onEdit}
          onOpenView={onOpenView}
          onClose={() => setMenu(null)}
        />
      )}
      <div className="legend">
        <LegendShape kind="decision" color={graph.colors.decision} label={t(lang, 'nodeDecision')} />
        <LegendShape kind="chance" color={graph.colors.chance} label={t(lang, 'nodeChance')} />
        <LegendShape kind="terminal" color={graph.colors.terminal} label={t(lang, 'nodeTerminal')} />
        <LegendShape kind="markov" color={graph.colors.markov} label={t(lang, 'nodeMarkov')} />
        <span><i style={{ background: graph.colors.optimal }} />{t(lang, 'optimal')}</span>
      </div>
    </div>
  )
}

const INSERT = ['decision', 'chance', 'terminal', 'markov', 'micro'] as const

function NodeMenu({
  node,
  tree,
  lang,
  x,
  y,
  ask,
  onEdit,
  onOpenView,
  onClose,
}: {
  node: TreeNode
  tree: TreeNode
  lang: Lang
  x: number
  y: number
  ask: boolean
  onEdit: (next: TreeNode) => void
  onOpenView: (view: 'markov' | 'psa') => void
  onClose: () => void
}) {
  const [adding, setAdding] = useState(ask)
  const link = incoming(tree, node.id)
  const label = (type: (typeof INSERT)[number]) => {
    if (type === 'micro') return t(lang, 'microNode')
    if (type === 'decision') return t(lang, 'nodeDecision')
    if (type === 'chance') return t(lang, 'nodeChance')
    if (type === 'terminal') return t(lang, 'nodeTerminal')
    return t(lang, 'nodeMarkov')
  }
  function apply(type: (typeof INSERT)[number]) {
    if (type === 'micro') {
      onEdit(setNodeType(tree, node.id, 'markov'))
      onOpenView('psa')
    } else if (type === 'markov') {
      onEdit(setNodeType(tree, node.id, 'markov'))
      onOpenView('markov')
    } else {
      onEdit(setNodeType(tree, node.id, type))
    }
    onClose()
  }
  function insert(type: (typeof INSERT)[number]) {
    const kind = type === 'micro' ? 'markov' : type
    onEdit(addBranch(tree, node.id, kind, label(type)))
    if (type === 'markov') onOpenView('markov')
    if (type === 'micro') onOpenView('psa')
    onClose()
  }
  return (
    <div className="node-menu" style={{ left: x, top: y }} data-hit="1" onPointerDown={(event) => event.stopPropagation()}>
      <strong>{t(lang, 'nodeMenu')}</strong>
      <button className="btn" onClick={() => setAdding((value) => !value)}>{t(lang, 'addBranch')}</button>
      {adding && (
        <div className="type-picker">
          <span className="menu-label">{t(lang, 'addAsk')}</span>
          {INSERT.map((type) => (
            <button key={type} onClick={() => insert(type)}>{label(type)}</button>
          ))}
        </div>
      )}
      <div className="menu-label">{t(lang, 'changeType')}</div>
      <div className="type-picker">
        {INSERT.map((type) => (
          <button key={type} className={node.type === type ? 'on' : ''} onClick={() => apply(type)}>{label(type)}</button>
        ))}
      </div>
      <label className="field"><span>{t(lang, 'name')}</span><input value={node.name} onChange={(event) => onEdit(updateNode(tree, node.id, { name: event.target.value }))} /></label>
      {link && (
        <>
          <label className="field"><span>{t(lang, 'branchLabel')}</span><input value={link.branch.label} onChange={(event) => onEdit(updateBranch(tree, link.branch.id, { label: event.target.value }))} /></label>
          <label className="field"><span>{t(lang, 'probShort')}</span><input value={link.branch.probability} onChange={(event) => onEdit(updateBranch(tree, link.branch.id, { probability: event.target.value }))} /></label>
        </>
      )}
      <label className="field"><span>{t(lang, 'cost')}</span><input value={node.payoffs.cost ?? '0'} onChange={(event) => onEdit(updateNode(tree, node.id, { payoffs: { ...node.payoffs, cost: event.target.value } }))} /></label>
      <label className="field"><span>{t(lang, 'effect')}</span><input value={node.payoffs.effect ?? '0'} onChange={(event) => onEdit(updateNode(tree, node.id, { payoffs: { ...node.payoffs, effect: event.target.value } }))} /></label>
      <button className="btn danger" disabled={!link} onClick={() => { if (link) onEdit(removeBranch(tree, link.branch.id)); onClose() }}>{t(lang, 'deleteNode')}</button>
    </div>
  )
}

function LegendShape({ kind, color, label }: { kind: string; color: string; label: string }) {
  return (
    <span className="legend-item">
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        {kind === 'decision' && <rect x="3" y="3" width="10" height="10" fill="none" stroke={color} strokeWidth="1.4" />}
        {kind === 'chance' && <circle cx="8" cy="8" r="5" fill="none" stroke={color} strokeWidth="1.4" />}
        {kind === 'terminal' && <polygon points="3,4 3,12 13,8" fill="none" stroke={color} strokeWidth="1.4" />}
        {kind === 'markov' && (
          <>
            <circle cx="8" cy="8" r="5.5" fill="none" stroke={color} strokeWidth="1.4" />
            <text x="8" y="11" textAnchor="middle" fontSize="7" fill={color}>M</text>
          </>
        )}
      </svg>
      {label}
    </span>
  )
}

function NodeGlyph({
  item,
  graph,
  selected,
  collapsed,
  pay,
  hover,
  lang,
  symbol,
  decimals,
  pub,
  onHover,
  onToggle,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onContext,
  onAdd,
  onMore,
}: {
  item: { node: TreeNode; x: number; y: number }
  graph: GraphStyle
  selected: boolean
  collapsed: boolean
  pay?: PayoffMap
  hover: boolean
  lang: Lang
  symbol: string
  decimals: number
  pub: boolean
  onHover: (id: string | null) => void
  onToggle: () => void
  onPointerDown: (event: ReactPointerEvent<SVGGElement>) => void
  onPointerMove: (event: ReactPointerEvent<SVGGElement>) => void
  onPointerUp: (event: ReactPointerEvent<SVGGElement>) => void
  onContext: (event: ReactMouseEvent<SVGGElement>) => void
  onAdd: (event: ReactMouseEvent<SVGGElement>) => void
  onMore: (event: ReactMouseEvent<SVGGElement>) => void
}) {
  const scale = graph.nodeScale
  const s = NODE_RADIUS * scale
  const color = graph.colors[item.node.type]
  const stroke = selected ? graph.colors.optimal : pub ? graph.colors.text : color
  const ink = pub ? graph.colors.text : color
  const { x, y, node } = item
  return (
    <g
      data-hit="1"
      style={{ cursor: 'grab' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onContextMenu={onContext}
      onMouseEnter={() => onHover(node.id)}
      onMouseLeave={() => onHover(null)}
    >
      {node.type === 'decision' && <rect x={x - s} y={y - s} width={s * 2} height={s * 2} fill={color} fillOpacity={pub ? 0 : 0.14} stroke={stroke} strokeWidth={selected ? 1.6 : 1.15} />}
      {node.type === 'chance' && <circle cx={x} cy={y} r={s} fill={color} fillOpacity={pub ? 0 : 0.14} stroke={stroke} strokeWidth={selected ? 1.6 : 1.15} />}
      {node.type === 'terminal' && (
        <polygon points={`${x - s},${y - s * 0.8} ${x - s},${y + s * 0.8} ${x + s},${y}`} fill={color} fillOpacity={pub ? 0 : 0.14} stroke={stroke} strokeWidth={selected ? 1.6 : 1.15} />
      )}
      {(node.type === 'markov' || node.type === 'logic' || node.type === 'clone') && (
        <circle cx={x} cy={y} r={s} fill={color} fillOpacity={pub ? 0 : 0.14} stroke={stroke} strokeWidth={selected ? 1.6 : 1.15} strokeDasharray={node.type === 'clone' ? '3 2' : undefined} />
      )}
      <text x={x} y={y + 3} textAnchor="middle" fontSize={9 * scale} fontFamily={graph.fontFamily} fill={ink} fontWeight="650">
        {glyph(node.type)}
      </text>
      {graph.show.nodeNames && (
        <text x={x} y={y - s - 8} textAnchor="middle" fontSize={graph.fontSize} fontFamily={graph.fontFamily} fill={graph.colors.text} fontWeight="650">
          {node.name}
        </text>
      )}
      {graph.show.payoffs && node.type === 'terminal' && (
        <text x={x + s + 8} y={y + 4} fontSize={graph.fontSize - 1} fontFamily={graph.fontFamily} fill={graph.colors.muted}>
          {showFormula(node.payoffs.cost, symbol, decimals, lang)} · {showFormula(node.payoffs.effect, '', decimals, lang)}
        </text>
      )}
      {graph.show.expectedValue && pay && (
        <text x={x} y={y + s + 14} textAnchor="middle" fontSize={graph.fontSize - 2} fontFamily={graph.fontFamily} fill={graph.colors.optimal}>
          {t(lang, 'ev')} {formatMoney(pay.cost ?? 0, symbol, decimals, lang)} · {formatFixed(pay.effect ?? 0, decimals)}
        </text>
      )}
      {hover && (
        <g onPointerDown={(event) => event.stopPropagation()}>
          <g onClick={onAdd}>
            <circle cx={x - s - 12} cy={y - 8} r="7" fill={graph.colors.background} stroke={graph.colors.muted} strokeWidth="1" />
            <text x={x - s - 12} y={y - 4} textAnchor="middle" fontSize="11" fill={graph.colors.text}>+</text>
          </g>
          <g onClick={onMore}>
            <circle cx={x - s - 12} cy={y + 8} r="7" fill={graph.colors.background} stroke={graph.colors.muted} strokeWidth="1" />
            <text x={x - s - 12} y={y + 12} textAnchor="middle" fontSize="11" fill={graph.colors.text}>⋯</text>
          </g>
        </g>
      )}
      {node.branches.length > 0 && (
        <g onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onToggle() }}>
          <circle cx={x + s + 9} cy={y} r="6" fill={graph.colors.background} stroke={graph.colors.line} />
          <text x={x + s + 9} y={y + 3} textAnchor="middle" fontSize="10" fill={graph.colors.text}>{collapsed ? '+' : '–'}</text>
        </g>
      )}
    </g>
  )
}

function Minimap({
  layout,
  cam,
  host,
  edgeStyle,
  onJump,
}: {
  layout: Layout
  cam: { x: number; y: number; k: number }
  host: HTMLDivElement | null
  edgeStyle: 'curve' | 'orthogonal'
  onJump: (x: number, y: number) => void
}) {
  const width = Math.max(layout.width, 1)
  const height = Math.max(layout.height, 1)
  const stroke = Math.max(width, height) / 90
  const vx = host ? -cam.x / cam.k : 0
  const vy = host ? -cam.y / cam.k : 0
  const vw = host ? host.clientWidth / cam.k : 100
  const vh = host ? host.clientHeight / cam.k : 100
  return (
    <svg className="minimap" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" onClick={(event) => {
      const rect = event.currentTarget.getBoundingClientRect()
      const wx = ((event.clientX - rect.left) / rect.width) * width
      const wy = ((event.clientY - rect.top) / rect.height) * height
      if (!host) return
      onJump(host.clientWidth / 2 - wx * cam.k, host.clientHeight / 2 - wy * cam.k)
    }}>
      {layout.edges.map((edge) => (
        <path key={edge.id} d={edgePath(edgeStyle, edge.x1, edge.y1, edge.x2, edge.y2)} fill="none" stroke="#5c6b80" strokeWidth={stroke} />
      ))}
      {layout.nodes.map((item) => (
        <circle key={item.node.id} cx={item.x} cy={item.y} r={stroke * 1.6} fill="#206CEF" />
      ))}
      <rect x={vx} y={vy} width={vw} height={vh} fill="rgba(32,108,239,0.12)" stroke="#206CEF" strokeWidth={stroke} />
    </svg>
  )
}

function edgeParent(layout: Layout, edge: Layout['edges'][number]): string {
  const parent = layout.nodes.find((item) => item.node.branches.some((branch) => branch.id === edge.id))
  return parent?.node.id ?? ''
}

function signature(node: TreeNode): string {
  return `${node.id}:${node.branches.map((branch) => signature(branch.child)).join(',')}`
}

function glyph(type: TreeNode['type']): string {
  if (type === 'decision') return 'D'
  if (type === 'chance') return 'C'
  if (type === 'markov') return 'M'
  if (type === 'logic') return '?'
  if (type === 'clone') return '⧉'
  return ''
}

function showFormula(text: string | undefined, symbol: string, digits: number, lang: Lang): string {
  const value = (text ?? '0').trim()
  if (/^-?\d+(\.\d+)?$/.test(value)) {
    const number = Number(value)
    return symbol ? formatMoney(number, symbol, digits, lang) : formatFixed(number, digits)
  }
  return value || '0'
}

function formatFixed(value: number, digits: number): string {
  if (!Number.isFinite(value)) return '—'
  return value.toFixed(digits)
}
