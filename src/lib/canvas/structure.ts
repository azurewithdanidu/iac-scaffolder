// Reads the structure of hand-written Bicep for display: the modules a template deploys, what each is given, and how they depend on each other.
// It is a tolerant reader, not a Bicep parser: what it does not recognise is left out rather than guessed. It never changes the Bicep.

export interface ModuleParam { name: string; value: string }
export interface ModuleInfo {
  symbol: string
  reference: string
  // 'avm' is a public Azure Verified Module, 'registry' another registry module, 'local' a Bicep file in the repository.
  kind: 'avm' | 'registry' | 'local'
  title: string
  version?: string
  // The module's `name` property, as written.
  deploymentName?: string
  params: ModuleParam[]
  // Symbols named in `dependsOn`, and symbols whose outputs, id or name this module reads.
  dependsOn: string[]
  uses: string[]
  condition?: string
  loop?: string
  scope?: string
  line: number
}

const words = (text: string) => text.split(/[-_.]/).filter(Boolean).map(word => word[0].toUpperCase() + word.slice(1)).join(' ')
const maxValue = 240

export function describeReference(symbol: string, reference: string): Pick<ModuleInfo, 'kind' | 'title' | 'version'> {
  const avm = /^br\/public:(avm\/(?:res|ptn|utl)\/[a-z0-9/-]+):(\d+\.\d+\.\d+)$/.exec(reference)
  if (avm) return { kind: 'avm', title: words(avm[1].split('/').pop() ?? avm[1]), version: avm[2] }
  if (/^(br|ts)[/:]/.test(reference)) {
    const [path, version] = reference.replace(/^(br|ts)[/:]/, '').split(':')
    return { kind: 'registry', title: words((path.split('/').pop() ?? path).replace(/\.bicep$/, '')), ...(version ? { version } : {}) }
  }
  return { kind: 'local', title: words((reference.split('/').pop() ?? reference).replace(/\.bicep$/, '') || symbol) }
}

// Index just past the string that starts at `from` (a single-quoted string, or a ''' multi-line one).
function skipString(text: string, from: number): number {
  if (text.startsWith("'''", from)) { const end = text.indexOf("'''", from + 3); return end < 0 ? text.length : end + 3 }
  let index = from + 1
  while (index < text.length && text[index] !== "'" && text[index] !== '\n') index += text[index] === '\\' ? 2 : 1
  return Math.min(index + 1, text.length)
}

// Index of the bracket that closes the one at `open`, or -1.
function closing(text: string, open: number): number {
  let depth = 0
  for (let index = open; index < text.length;) {
    const char = text[index]
    if (char === "'") { index = skipString(text, index); continue }
    if (text.startsWith('//', index)) { while (index < text.length && text[index] !== '\n') index++; continue }
    if (text.startsWith('/*', index)) { const end = text.indexOf('*/', index + 2); index = end < 0 ? text.length : end + 2; continue }
    if (char === '{' || char === '[' || char === '(') depth++
    else if (char === '}' || char === ']' || char === ')') { depth--; if (depth === 0) return index }
    index++
  }
  return -1
}

// The top-level `key: value` entries of an object body (the text between its braces).
function properties(body: string): Array<{ key: string; value: string }> {
  const entries: Array<{ key: string; value: string }> = []
  let depth = 0
  let start = 0
  const flush = (end: number) => {
    const entry = /^\s*(?:([A-Za-z_][A-Za-z0-9_]*)|'([^'\n]+)')\s*:\s*([\s\S]*?)\s*$/.exec(body.slice(start, end))
    if (entry) entries.push({ key: entry[1] ?? entry[2], value: entry[3] })
  }
  for (let index = 0; index < body.length;) {
    const char = body[index]
    if (char === "'") { index = skipString(body, index); continue }
    if (body.startsWith('//', index)) { while (index < body.length && body[index] !== '\n') index++; continue }
    if (body.startsWith('/*', index)) { const end = body.indexOf('*/', index + 2); index = end < 0 ? body.length : end + 2; continue }
    if (char === '{' || char === '[' || char === '(') depth++
    else if (char === '}' || char === ']' || char === ')') depth--
    else if ((char === '\n' || char === ',') && depth === 0) { flush(index); start = index + 1 }
    index++
  }
  flush(body.length)
  return entries
}

const oneLine = (text: string) => {
  const flat = text.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim()
  return flat.length > maxValue ? `${flat.slice(0, maxValue - 3)}...` : flat
}

export function parseModules(source: string): ModuleInfo[] {
  const found: ModuleInfo[] = []
  for (const match of Array.from(source.matchAll(/^module\s+([A-Za-z_][A-Za-z0-9_]*)\s+'([^'\n]+)'\s*=\s*/gm))) {
    const symbol = match[1]
    const afterEquals = (match.index ?? 0) + match[0].length
    const open = source.indexOf('{', afterEquals)
    const header = open < 0 ? '' : source.slice(afterEquals, open)
    const end = open < 0 ? -1 : closing(source, open)
    if (end < 0 || /\n\s*\n/.test(header)) continue
    const condition = /^\s*if\s*(\([\s\S]*\))\s*$/.exec(header)?.[1]
    const loop = /^\s*\[\s*for\s+([\s\S]*?):\s*$/.exec(header)?.[1]
    const body = properties(source.slice(open + 1, end))
    const valueOf = (key: string) => body.find(item => item.key === key)?.value
    const params = properties((() => { const value = valueOf('params'); return value && value.startsWith('{') && closing(value, 0) > 0 ? value.slice(1, closing(value, 0)) : '' })())
      .map(item => ({ name: item.key, value: oneLine(item.value) }))
    const dependsOnText = valueOf('dependsOn') ?? ''
    found.push({
      symbol, reference: match[2], ...describeReference(symbol, match[2]),
      ...(valueOf('name') ? { deploymentName: oneLine(valueOf('name') as string) } : {}),
      params,
      dependsOn: Array.from(new Set(Array.from(dependsOnText.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g), item => item[0]))),
      uses: [],
      ...(condition ? { condition: oneLine(condition) } : {}),
      ...(loop ? { loop: oneLine(loop) } : {}),
      ...(valueOf('scope') ? { scope: oneLine(valueOf('scope') as string) } : {}),
      line: source.slice(0, match.index ?? 0).split('\n').length,
    })
  }
  // A module uses another when it reads that module's outputs, id or name.
  const symbols = new Set(found.map(item => item.symbol))
  const texts = new Map<string, string>()
  for (const item of found) texts.set(item.symbol, [item.deploymentName ?? '', item.scope ?? '', item.condition ?? '', item.loop ?? '', ...item.params.map(param => param.value)].join('\n'))
  for (const item of found) {
    item.uses = Array.from(new Set(Array.from((texts.get(item.symbol) ?? '').matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*(?:\.|\[[^\]]*\]\s*\.)\s*(?:outputs|id|name)\b/g), match => match[1])))
      .filter(name => name !== item.symbol && symbols.has(name))
    item.dependsOn = item.dependsOn.filter(name => name !== item.symbol && symbols.has(name))
  }
  return found
}

// The repository path of a local module reference such as './modules/network.bicep', relative to the file that names it.
export function resolveLocalModule(fromPath: string, reference: string): string | null {
  if (!reference || /^(br|ts)[/:]/.test(reference) || reference.startsWith('/') || reference.includes('\\')) return null
  const parts = fromPath.split('/').slice(0, -1)
  for (const part of reference.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') { if (!parts.length) return null; parts.pop() } else parts.push(part)
  }
  return parts.length && /\.bicep$/.test(parts[parts.length - 1]) ? parts.join('/') : null
}

// Arrows between modules, from the module that is depended on or read to the module that depends on or reads it.
export function moduleEdges(modules: ModuleInfo[]): Array<{ from: string; to: string; kind: 'uses' | 'dependsOn' }> {
  return modules.flatMap(item => [
    ...item.uses.map(from => ({ from, to: item.symbol, kind: 'uses' as const })),
    ...item.dependsOn.filter(from => !item.uses.includes(from)).map(from => ({ from, to: item.symbol, kind: 'dependsOn' as const })),
  ])
}

export interface PlacedModule { symbol: string; x: number; y: number }

// Modules in layers by how many modules they build on, so arrows run one way: left to right (each layer a column) or top to bottom (each layer a row).
// An expanded module gets the taller slot, and the slot of a layer is as tall as its tallest module.
export function layoutModules(modules: ModuleInfo[], options: { origin: { x: number; y: number }; expanded: ReadonlySet<string>; collapsedHeight: number; expandedHeight: number; columnWidth: number; gap: number; direction?: 'right' | 'down' }): { placed: PlacedModule[]; height: number } {
  const edges = moduleEdges(modules)
  const layer = new Map<string, number>()
  const depth = (symbol: string, trail: string[] = []): number => {
    if (layer.has(symbol)) return layer.get(symbol) as number
    if (trail.includes(symbol)) return 0
    const value = Math.max(-1, ...edges.filter(edge => edge.to === symbol).map(edge => depth(edge.from, [...trail, symbol]))) + 1
    layer.set(symbol, value)
    return value
  }
  for (const item of modules) depth(item.symbol)
  const slotOf = (symbol: string) => options.expanded.has(symbol) ? options.expandedHeight : options.collapsedHeight

  if (options.direction === 'down') {
    const layers = Array.from(new Set(modules.map(item => layer.get(item.symbol) ?? 0))).sort((left, right) => left - right)
    let y = options.origin.y
    const placed: PlacedModule[] = []
    for (const index of layers) {
      const row = modules.filter(item => (layer.get(item.symbol) ?? 0) === index)
      row.forEach((item, position) => placed.push({ symbol: item.symbol, x: options.origin.x + position * options.columnWidth, y }))
      y += Math.max(...row.map(item => slotOf(item.symbol))) + options.gap
    }
    return { placed: modules.map(item => placed.find(entry => entry.symbol === item.symbol) as PlacedModule), height: Math.max(0, y - options.gap - options.origin.y) }
  }

  const tops = new Map<number, number>()
  let height = 0
  const placed = modules.map(item => {
    const column = layer.get(item.symbol) ?? 0
    const y = tops.get(column) ?? options.origin.y
    const slot = slotOf(item.symbol)
    tops.set(column, y + slot + options.gap)
    height = Math.max(height, y + slot - options.origin.y)
    return { symbol: item.symbol, x: options.origin.x + column * options.columnWidth, y }
  })
  return { placed, height }
}
