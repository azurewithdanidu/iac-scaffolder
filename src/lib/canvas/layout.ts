import type { CanvasModel } from './model'

const columnWidth = 340
const rowHeight = 200
const origin = { x: 80, y: 80 }

// Layers resources left to right by link direction: a link's source sits left of its target, unlinked resources fill the first column.
export function autoArrange(model: CanvasModel): CanvasModel {
  const ids = model.resources.map(resource => resource.id)
  const known = new Set(ids)
  const candidates = model.links.filter(link => known.has(link.source) && known.has(link.target) && link.source !== link.target)
  // A link that would close a cycle is ignored for layout so that layers stay well defined.
  const edges: typeof candidates = []
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true
    if (seen.has(from)) return false
    seen.add(from)
    return edges.some(edge => edge.source === from && reaches(edge.target, to, seen))
  }
  for (const link of candidates) if (!reaches(link.target, link.source)) edges.push(link)
  const layer = new Map(ids.map(id => [id, 0]))
  for (let pass = 0; pass < ids.length; pass++) {
    let changed = false
    for (const edge of edges) {
      const wanted = (layer.get(edge.source) ?? 0) + 1
      if (wanted > (layer.get(edge.target) ?? 0)) { layer.set(edge.target, wanted); changed = true }
    }
    if (!changed) break
  }
  const rows = new Map<number, number>()
  const resources = model.resources.map(resource => {
    const column = layer.get(resource.id) ?? 0
    const row = rows.get(column) ?? 0
    rows.set(column, row + 1)
    return { ...resource, position: { x: origin.x + column * columnWidth, y: origin.y + row * rowHeight } }
  })
  const tallest = Math.max(0, ...Array.from(rows.values()))
  return {
    ...model,
    resources,
    ...(model.customCode.trim() ? { customPosition: { x: origin.x, y: origin.y + tallest * rowHeight } } : {}),
  }
}
