import { blankModel, pay } from '../model/defaults'
import type { DirichletDist, DistributionSpec, HealthModel, MarkovState, TreeNode, Variable } from './types'

export interface TrexImportNotes {
  warnings: string[]
  monteCarlo: { trials: number; runTrials: boolean; samples: number }
  distributions: number
}

interface XmlEl {
  name: string
  attrs: Record<string, string>
  children: XmlEl[]
}

const NODE_TYPES: Record<string, TreeNode['type']> = {
  DecisionNode: 'decision',
  ChanceNode: 'chance',
  TerminalNode: 'terminal',
  MarkovNode: 'markov',
  LogicNode: 'logic',
  BooleanNode: 'logic',
  CloneNode: 'clone',
}

/** TreeAge separates function arguments with semicolons. */
export function translateTreeAgeFormula(source: string): string {
  let depth = 0
  let out = ''
  for (const char of source.trim()) {
    if (char === '(' || char === '[') depth += 1
    if (char === ')' || char === ']') depth = Math.max(0, depth - 1)
    out += char === ';' && depth > 0 ? ',' : char
  }
  return out.replace(/_STAGE\b/g, '_stage')
}

export function importTrex(xml: string, options: { name?: string } = {}): HealthModel {
  const root = parseXml(xml)
  const treeEl = findFirst(root, 'Tree') ?? root
  const notes: string[] = []
  const preferences = new Map<string, string>()
  for (const pref of findAll(treeEl, 'Preference')) {
    if (pref.attrs.Name) preferences.set(pref.attrs.Name, pref.attrs.Value ?? '')
  }
  const variableValues = new Map<string, string>()
  const rootNode = childrenNamed(treeEl, 'Node')[0]
  if (rootNode) {
    for (const def of childrenNamed(rootNode, 'Definition')) {
      if (def.attrs.Variable) variableValues.set(def.attrs.Variable, translateTreeAgeFormula(def.attrs.Value ?? '0'))
    }
  }
  const variables: Variable[] = childrenNamed(treeEl, 'Variable').map((variable) => {
    const name = variable.attrs.NameID || variable.attrs.Variable || 'v'
    const range = childrenNamed(variable, 'SensitivityRange')[0]
    const low = range?.attrs.LowValue
    const high = range?.attrs.HighValue
    return {
      name,
      expression: variableValues.get(name) ?? variable.attrs.Value ?? '0',
      description: [variable.attrs.Label, variable.attrs.Comment].filter(Boolean).join(' — ') || undefined,
      low: low !== undefined && low !== '' ? Number(low) : undefined,
      high: high !== undefined && high !== '' ? Number(high) : undefined,
    }
  })
  for (const [name, value] of variableValues) {
    if (!variables.some((item) => item.name === name)) variables.push({ name, expression: value, description: undefined, low: undefined, high: undefined })
  }
  if (!rootNode) throw new Error('trex-no-tree')
  const converted = childrenNamed(treeEl, 'Distribution').map((el) => convertDistribution(el, notes))
  const distributions = converted.filter((dist): dist is { name: string; type: string; spec: DistributionSpec } => Boolean(dist.spec))
  const dirichlet: DirichletDist[] = converted.flatMap((dist) => (dist.dirichlet ? [dist.dirichlet] : []))
  for (const dist of distributions) {
    if (!variables.some((item) => item.name === dist.name)) {
      variables.push({ name: dist.name, expression: '', description: dist.type, low: undefined, high: undefined, distribution: dist.spec })
    }
  }
  for (const variable of variables) {
    const hit = distributions.find((dist) => dist.name === variable.expression)
    if (hit) variable.distribution = hit.spec
  }
  const variableNames = new Set(variables.map((item) => item.name))
  const model = blankModel()
  model.name = options.name ?? rootNode.attrs.Label ?? rootNode.attrs.NameID ?? 'TreeAge'
  model.description =
    'Importado de TreeAge (.trex). annuity y discount son valor presente. Las tablas se consultan con nombre[edad].'
  model.tree = convertNode(rootNode, variableNames, true, notes, preferences)
  model.variables = variables
  model.dirichlet = dirichlet
  model.tables = childrenNamed(treeEl, 'Table').map((table) => convertTable(table, notes))
  model.preferences.currencySymbol = preferences.get('currencySymbol') || '$'
  model.preferences.decimals = Number(preferences.get('forPayoff1evDecPlaces') ?? 2)
  const samples = Number(preferences.get('monteNumSamples') || preferences.get('monteNumTrials') || 0)
  if (samples > 0) model.preferences.psaTrials = samples
  const imported = importedWtp(preferences, variables)
  if (imported === null) {
    model.preferences.wtp = 5000
    notes.push('El archivo no trae umbral de pago (willingnessToPay). Se asume 5000.')
  } else {
    model.preferences.wtp = imported
  }
  if (model.preferences.wtp > model.preferences.wtpMax) model.preferences.wtpMax = model.preferences.wtp
  model.preferences.referenceStrategyId = model.tree.branches[0]?.id
  const payoff2 = preferences.get('forPayoff2unitsText')
  if (payoff2 && payoff2 !== 'None') {
    const effect = model.payoffs.find((item) => item.role === 'effect')
    if (effect) effect.label = payoff2
  }
  const opt2 = (preferences.get('optType2') ?? '').toLowerCase()
  if (opt2.includes('low')) model.preferences.effectDirection = 'minimize'
  model.payoffs.find((item) => item.role === 'cost')!.label = 'Costo'
  const extraPayoffs = new Set<string>()
  collectPayoffIds(model.tree, extraPayoffs)
  for (const id of extraPayoffs) {
    if (!model.payoffs.some((item) => item.id === id)) model.payoffs.push({ id, label: id, role: 'other' })
  }
  if (samples === 0 && distributions.length === 0 && dirichlet.length === 0) {
    notes.push('El archivo no define distribuciones. El Monte Carlo del .trex no está activado.')
  }
  model.importNotes = notes
  return model
}

/** Write a TreeAge-readable .trex for the current decision tree, variables, tables and distributions. */
export function exportTrex(model: HealthModel): string {
  const prefs = [
    prefXml('currencySymbol', model.preferences.currencySymbol),
    prefXml('willingnessToPay', String(model.preferences.wtp)),
    prefXml('forPayoff2unitsText', model.payoffs.find((item) => item.role === 'effect')?.label ?? 'AVAC'),
    prefXml('optType2', model.preferences.effectDirection === 'minimize' ? 'opt_low' : 'opt_high'),
  ].join('')
  const variables = model.variables.map((variable) => `<Variable NameID="${xmlAttr(variable.name)}" Label="${xmlAttr(variable.description ?? variable.name)}"/>`).join('')
  const tables = model.tables.map((table) => {
    const rows = table.rows.map((row) => `<Row Index="${row[0]}" Values="${row.slice(1).join(';')}"/>`).join('')
    return `<Table NameID="${xmlAttr(table.name)}" LookupMethod="${table.interpolate ? 'Interpolate' : 'Exact'}">${rows}</Table>`
  }).join('')
  const distributions = model.variables.filter((variable) => variable.distribution).map((variable) => {
    const spec = variable.distribution!
    const params = spec.args.map((arg, index) => `<Parameter Name="p${index + 1}" Value="${xmlAttr(arg)}"/>`).join('')
    return `<Distribution NameID="${xmlAttr(variable.name)}" Type="${xmlAttr(spec.type)}">${params}</Distribution>`
  }).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<tree:Tree xmlns:tree="http://www.treeage.com/modeldefs/tree">${nodeXml(model.tree)}${variables}${tables}${distributions}<PreferenceSet>${prefs}</PreferenceSet></tree:Tree>`
}

function nodeXml(node: TreeNode, probability?: string): string {
  const type = node.type === 'decision' ? 'DecisionNode' : node.type === 'chance' ? 'ChanceNode' : node.type === 'markov' ? 'MarkovNode' : node.type === 'logic' ? 'LogicNode' : node.type === 'clone' ? 'CloneNode' : 'TerminalNode'
  const defs = (node.definitions ?? []).map((def) => `<Definition Variable="${xmlAttr(def.name)}" Value="${xmlAttr(def.expression)}"/>`).join('')
  const prob = probability !== undefined ? `<Prob Value="${xmlAttr(probability)}"/>` : ''
  const payoffs = `<Payoff Set="1" Value="${xmlAttr(node.payoffs.cost ?? '0')}"/><Payoff Set="2" Value="${xmlAttr(node.payoffs.effect ?? '0')}"/>`
  const kids = node.branches.map((branch) => nodeXml(branch.child, branch.probability)).join('')
  const markov = node.markov ? `<Termination Value="${xmlAttr(node.markov.termination || `_stage = ${node.markov.cycles}`)}"/>` : ''
  return `<Node NodeType="${type}" Label="${xmlAttr(node.name)}" NameID="${xmlAttr(node.id)}">${prob}${defs}${payoffs}${kids}${markov}</Node>`
}

function prefXml(name: string, value: string): string {
  return `<Preference Name="${xmlAttr(name)}" Value="${xmlAttr(value)}"/>`
}

function xmlAttr(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/** TreeAge stores the cost-effectiveness threshold as willingnessToPay. A bare number is kept; a variable is resolved when its expression is numeric. */
function importedWtp(preferences: Map<string, string>, variables: Variable[]): number | null {
  const raw = preferences.get('willingnessToPay')?.trim()
  if (!raw) return null
  const direct = Number(raw)
  if (Number.isFinite(direct)) return direct
  const variable = variables.find((item) => item.name === raw)
  if (!variable) return null
  const nested = Number(variable.expression)
  return Number.isFinite(nested) ? nested : null
}

export function trexNotes(xml: string): TrexImportNotes {
  const root = parseXml(xml)
  const treeEl = findFirst(root, 'Tree') ?? root
  const preferences = new Map<string, string>()
  for (const pref of findAll(treeEl, 'Preference')) preferences.set(pref.attrs.Name ?? '', pref.attrs.Value ?? '')
  const distributions = countNamed(treeEl, 'Distribution')
  return {
    warnings: distributions === 0 ? ['El archivo no define distribuciones. El Monte Carlo del .trex no está activado.'] : [],
    monteCarlo: {
      trials: Number(preferences.get('monteNumTrials') ?? 0),
      runTrials: preferences.get('monteRunTrials') === 'true',
      samples: Number(preferences.get('monteNumSamples') ?? 0),
    },
    distributions,
  }
}

function convertNode(el: XmlEl, variableNames: Set<string>, isRoot: boolean, notes: string[], preferences: Map<string, string>): TreeNode {
  const type = NODE_TYPES[el.attrs.NodeType ?? ''] ?? 'chance'
  if (type === 'markov') return convertMarkov(el, variableNames, notes, preferences)
  const definitions = childrenNamed(el, 'Definition')
    .filter((def) => !(isRoot && variableNames.has(def.attrs.Variable ?? '')))
    .map((def) => ({ name: def.attrs.Variable ?? 'x', expression: translateTreeAgeFormula(def.attrs.Value ?? '0') }))
  const payoffs = payoffMap(el)
  const branches = childrenNamed(el, 'Node').map((child) => {
    const prob = childrenNamed(child, 'Prob')[0]
    const probability = type === 'decision' ? '1' : translateTreeAgeFormula(prob?.attrs.Value ?? '0')
    return {
      id: safeId(prob?.attrs['xmi:id'] || `${child.attrs['xmi:id'] ?? child.attrs.NameID}_b`),
      label: labelOf(child),
      probability,
      payoffs: pay(),
      child: convertNode(child, variableNames, false, notes, preferences),
    }
  })
  const node: TreeNode = {
    id: safeId(el.attrs['xmi:id'] || el.attrs.NameID || 'nodo'),
    type,
    name: labelOf(el),
    payoffs,
    branches,
    definitions: definitions.length ? definitions : undefined,
    notes: el.attrs.Comment || undefined,
  }
  const data = markovData(el)
  const jump = data?.attrs.MarkovJumpState
  if (jump) node.jumpTo = stateKey(jump)
  for (const reward of childrenNamed(data ?? { name: '', attrs: {}, children: [] }, 'TransitionReward')) {
    const set = reward.attrs.Set ?? '1'
    const key = set === '1' ? 'cost' : set === '2' ? 'effect' : `payoff${set}`
    node.payoffs[key] = formulaOf(reward)
  }
  return node
}

function convertMarkov(el: XmlEl, variableNames: Set<string>, notes: string[], preferences: Map<string, string>): TreeNode {
  const termination = translateTreeAgeFormula(childrenNamed(el, 'Termination')[0]?.attrs.Value ?? '')
  const parsed = cyclesFromTermination(termination)
  if (termination && parsed === null) {
    notes.push(`Markov «${labelOf(el)}»: no se pudo leer la condición de parada «${termination}». Se dejan 10 ciclos y la condición queda escrita.`)
  }
  const cycles = parsed ?? 10
  const states = childrenNamed(el, 'Node').filter(isMarkovState).map((child) => convertState(child, variableNames, notes, preferences))
  const discountCost = prefNumber(preferences, ['forPayoff1discountRate', 'markovDiscountRate1', 'discountRate1', 'discountRate'])
  const discountEffect = prefNumber(preferences, ['forPayoff2discountRate', 'markovDiscountRate2', 'discountRate2'])
  const cycleLength = prefNumber(preferences, ['cycleLength', 'markovCycleLength', 'markovCycleLen']) ?? 1
  const startAge = prefNumber(preferences, ['startingAge', 'markovStartAge', 'startAge']) ?? 0
  const half = prefFlag(preferences, ['halfCycleCorrection', 'markovHalfCycleCorrection', 'useHalfCycleCorrection', 'markovUseHalfCycleCorrection'])
  if (discountCost === null && discountEffect === null) {
    notes.push(`Markov «${labelOf(el)}»: el archivo no trae tasas de descuento. Quedan en 0.`)
  }
  return {
    id: safeId(el.attrs['xmi:id'] || el.attrs.NameID || 'markov'),
    type: 'markov',
    name: labelOf(el),
    payoffs: pay(),
    branches: [],
    markov: {
      cycles: Number.isFinite(cycles) && cycles > 0 ? cycles : 10,
      cycleLength,
      startAge,
      method: half ? 'wcc' : 'traditional',
      discountTiming: half ? 'mid' : 'start',
      discountRates: { cost: discountCost ?? 0, effect: discountEffect ?? discountCost ?? 0 },
      termination: termination || undefined,
      initialProbabilities: states.map((state) => ({ stateId: state.id, probability: state.probability })),
      states: states.map(({ probability: _probability, ...state }) => state),
      trackers: [],
    },
  }
}

function cyclesFromTermination(termination: string): number | null {
  if (!termination.trim()) return null
  const ge = termination.match(/_stage\s*>=\s*(\d+(?:\.\d+)?)/)
  if (ge) return Number(ge[1])
  const gt = termination.match(/_stage\s*>\s*(\d+(?:\.\d+)?)/)
  if (gt) return Number(gt[1]) + 1
  const eq = termination.match(/_stage\s*=\s*(\d+(?:\.\d+)?)/)
  if (eq) return Number(eq[1])
  return null
}

function prefNumber(preferences: Map<string, string>, names: string[]): number | null {
  for (const name of names) {
    const raw = preferences.get(name)
    if (raw === undefined || raw === '') continue
    const value = Number(raw)
    if (Number.isFinite(value)) return value
  }
  return null
}

function prefFlag(preferences: Map<string, string>, names: string[]): boolean {
  for (const name of names) {
    const raw = (preferences.get(name) ?? '').toLowerCase()
    if (raw === 'true' || raw === '1' || raw === 'yes') return true
  }
  return false
}

function isMarkovState(el: XmlEl): boolean {
  const data = markovData(el)
  return Boolean(data) || el.attrs.NodeType === 'TerminalNode'
}

function convertState(el: XmlEl, variableNames: Set<string>, notes: string[], preferences: Map<string, string>): MarkovState & { probability: string } {
  const id = stateKey(labelOf(el))
  const data = markovData(el)
  const kind = data?.attrs['xsi:type'] ?? ''
  const absorbing = kind.includes('MarkovStateData') && !kind.includes('NonAbsorbing')
  const rewards = rewardFields(data)
  const probability = translateTreeAgeFormula(childrenNamed(el, 'Prob')[0]?.attrs.Value ?? '0')
  const transitionNodes = childrenNamed(el, 'Node')
  return {
    id,
    name: labelOf(el),
    absorbing: absorbing || transitionNodes.length === 0,
    probability,
    initial: rewards.initial,
    incremental: rewards.incremental,
    final: rewards.final,
    startup: pay(),
    cycle: pay(),
    event: pay(),
    transitions: [],
    transitionTree: transitionNodes.length ? transitionRoot(el, variableNames, notes, preferences) : undefined,
  }
}

function transitionRoot(state: XmlEl, variableNames: Set<string>, notes: string[], preferences: Map<string, string>): TreeNode {
  const node = convertNode({ ...state, attrs: { ...state.attrs, NodeType: 'ChanceNode' } }, variableNames, false, notes, preferences)
  node.payoffs = pay()
  return node
}

function rewardFields(data: XmlEl | undefined): { initial: Record<string, string>; incremental: Record<string, string>; final: Record<string, string> } {
  const initial = pay()
  const incremental = pay()
  const final = pay()
  if (!data) return { initial, incremental, final }
  for (const reward of childrenNamed(data, 'StateReward')) {
    const set = reward.attrs.Set ?? '1'
    const key = set === '1' ? 'cost' : set === '2' ? 'effect' : `payoff${set}`
    initial[key] = formulaOf(childrenNamed(reward, 'Init')[0])
    incremental[key] = formulaOf(childrenNamed(reward, 'Incr')[0])
    final[key] = formulaOf(childrenNamed(reward, 'Final')[0])
  }
  return { initial, incremental, final }
}

function formulaOf(el: XmlEl | undefined): string {
  return translateTreeAgeFormula(el?.attrs.Value ?? '0')
}

function markovData(el: XmlEl): XmlEl | undefined {
  return el.children.find((child) => child.name === 'MarkovData')
}

function convertTable(el: XmlEl, notes: string[]) {
  const rows = childrenNamed(el, 'Row').map((row) => [Number(row.attrs.Index), ...String(row.attrs.Values ?? '0').split(';').map(Number)])
  const width = Math.max(1, ...rows.map((row) => row.length - 1))
  const columns = ['index', ...Array.from({ length: width }, (_, index) => (index === 0 ? 'value' : `value${index + 1}`))]
  if (width > 1) notes.push(`Tabla «${el.attrs.NameID || 'tabla'}»: se importaron ${width} columnas de valor.`)
  return {
    name: el.attrs.NameID || 'tabla',
    columns,
    rows: rows.map((row) => columns.map((_, index) => row[index] ?? 0)),
    interpolate: (el.attrs.LookupMethod ?? '').toLowerCase().includes('interpolat'),
  }
}

function convertDistribution(el: XmlEl, notes: string[]): { name: string; type: string; spec?: DistributionSpec; dirichlet?: DirichletDist } {
  const params = new Map(childrenNamed(el, 'Parameter').map((item) => [(item.attrs.Name ?? '').toLowerCase(), translateTreeAgeFormula(item.attrs.Value ?? '0')]))
  const declared = (el.attrs.Type ?? '').toLowerCase().replace(/[^a-z]/g, '')
  const name = el.attrs.NameID || 'dist'
  const pick = (...keys: string[]) => {
    for (const key of keys) if (params.has(key)) return params.get(key)!
    return undefined
  }
  if (declared === 'dirichlet' || [...params.keys()].some((key) => /^alpha\d+$/.test(key))) {
    const alphas = [...params.entries()]
      .filter(([key]) => key.startsWith('alpha'))
      .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
      .map(([, value]) => value)
    if (alphas.length < 2) {
      notes.push(`Distribución Dirichlet «${name}» sin alfas suficientes. No se inventó otra distribución.`)
      return { name, type: 'dirichlet' }
    }
    notes.push(`Dirichlet «${name}»: se importaron ${alphas.length} alfas. Asigne los destinos en Datos si el archivo no los nombra.`)
    return { name, type: 'dirichlet', dirichlet: { name, alphas, targets: alphas.map((_, index) => `${name}_${index + 1}`), sampleRate: 'trial' } }
  }
  if (declared === 'beta' || (params.has('alpha') && params.has('beta') && !params.has('lambda') && declared !== 'gamma')) {
    return { name, type: 'beta', spec: { type: 'beta', args: [pick('alpha') ?? '1', pick('beta') ?? '1'] } }
  }
  if (declared === 'gamma' || params.has('lambda') || (params.has('alpha') && !params.has('mean') && declared !== 'beta')) {
    const alpha = pick('alpha') ?? '1'
    const lambda = pick('lambda') ?? '1'
    return { name, type: 'gamma', spec: { type: 'gamma', args: [alpha, `(1/(${lambda}))`] } }
  }
  if (declared === 'lognormal' || declared === 'lognorm') {
    return { name, type: 'lognormal', spec: { type: 'lognormal', args: [pick('mean', 'meanlog', 'mu') ?? '0', pick('stddev', 'sd', 'stdlog', 'sigma') ?? '1'] } }
  }
  if (declared === 'triangular' || declared === 'triangle') {
    return { name, type: 'triangular', spec: { type: 'triangular', args: [pick('min', 'minimum', 'low') ?? '0', pick('likeliest', 'mode', 'peak') ?? '0.5', pick('max', 'maximum', 'high') ?? '1'] } }
  }
  if (declared === 'uniform') {
    return { name, type: 'uniform', spec: { type: 'uniform', args: [pick('min', 'minimum', 'low') ?? '0', pick('max', 'maximum', 'high') ?? '1'] } }
  }
  if (declared === 'normal' || declared === '' || params.has('mean')) {
    return { name, type: 'normal', spec: { type: 'normal', args: [pick('mean') ?? '0', pick('stddev', 'sd') ?? '1'] } }
  }
  notes.push(`Distribución «${name}» de tipo «${el.attrs.Type || 'desconocido'}» no está soportada. No se sustituyó por normal(0, 1).`)
  return { name, type: declared || 'unknown' }
}

function collectPayoffIds(node: TreeNode, into: Set<string>) {
  for (const key of Object.keys(node.payoffs)) if (key !== 'cost' && key !== 'effect') into.add(key)
  for (const branch of node.branches) {
    for (const key of Object.keys(branch.payoffs)) if (key !== 'cost' && key !== 'effect') into.add(key)
    collectPayoffIds(branch.child, into)
  }
  if (node.markov) {
    for (const state of node.markov.states) {
      for (const bag of [state.initial, state.incremental, state.final]) {
        for (const key of Object.keys(bag)) if (key !== 'cost' && key !== 'effect') into.add(key)
      }
      if (state.transitionTree) collectPayoffIds(state.transitionTree, into)
    }
  }
}

function stateKey(label: string): string {
  const slug = label.trim().toLowerCase().replace(/\s+/g, '_')
  return /^[A-Za-z_]/.test(slug) ? slug : `s_${slug}`
}

function payoffMap(el: XmlEl): Record<string, string> {
  const result = pay()
  for (const payoff of childrenNamed(el, 'Payoff')) {
    const set = payoff.attrs.Set ?? '1'
    const formula = translateTreeAgeFormula(payoff.attrs.Value ?? '0')
    if (set === '1') result.cost = formula
    else if (set === '2') result.effect = formula
    else result[`payoff${set}`] = formula
  }
  return result
}

function labelOf(el: XmlEl): string {
  return el.attrs.Label || el.attrs.NameID || 'Nodo'
}

function safeId(value: string): string {
  const cleaned = value.replace(/[^\w.-]+/g, '_')
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : `n_${cleaned}`
}

function childrenNamed(el: XmlEl, name: string): XmlEl[] {
  return el.children.filter((child) => child.name === name)
}

function findAll(el: XmlEl, name: string, acc: XmlEl[] = []): XmlEl[] {
  if (el.name === name) acc.push(el)
  for (const child of el.children) findAll(child, name, acc)
  return acc
}

function findFirst(el: XmlEl, name: string): XmlEl | undefined {
  if (el.name === name) return el
  for (const child of el.children) {
    const found = findFirst(child, name)
    if (found) return found
  }
  return undefined
}

function countNamed(el: XmlEl, name: string): number {
  return (el.name === name ? 1 : 0) + el.children.reduce((sum, child) => sum + countNamed(child, name), 0)
}

function parseXml(source: string): XmlEl {
  const tokens = tokenize(source)
  let index = 0
  const root: XmlEl = { name: '#root', attrs: {}, children: [] }
  const stack: XmlEl[] = [root]
  while (index < tokens.length) {
    const token = tokens[index++]
    if (token.kind === 'open') {
      const el: XmlEl = { name: localName(token.name), attrs: token.attrs, children: [] }
      stack[stack.length - 1].children.push(el)
      if (!token.selfClosing) stack.push(el)
    } else if (token.kind === 'close') {
      const name = localName(token.name)
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === name) {
          stack.splice(i)
          break
        }
      }
    }
  }
  return root.children.length === 1 ? root.children[0] : root
}

function localName(name: string): string {
  const cut = name.lastIndexOf(':')
  return cut >= 0 ? name.slice(cut + 1) : name
}

type Token =
  | { kind: 'open'; name: string; attrs: Record<string, string>; selfClosing: boolean }
  | { kind: 'close'; name: string }

function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  const text = source.replace(/<\?[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '')
  const pattern = /<\/?([^\s/>]+)([^>]*)>/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    const closing = match[0].startsWith('</')
    const selfClosing = /\/>$/.test(match[0])
    if (closing) tokens.push({ kind: 'close', name: match[1] })
    else tokens.push({ kind: 'open', name: match[1], attrs: attrs(match[2]), selfClosing })
  }
  return tokens
}

function attrs(raw: string): Record<string, string> {
  const result: Record<string, string> = {}
  const pattern = /([\w:.-]+)\s*=\s*"([^"]*)"/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(raw))) result[match[1]] = decodeXml(match[2])
  return result
}

function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}
