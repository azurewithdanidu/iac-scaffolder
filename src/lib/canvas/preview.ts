import type { CanvasLink, CanvasModel, CanvasResource } from './model'

export type ChangeKind = 'added' | 'changed' | 'removed'

export interface CanvasPreview {
  model: CanvasModel
  resources: Map<string, ChangeKind>
  links: Map<string, ChangeKind>
  summary: { added: number; changed: number; removed: number }
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
const linkKey = (link: CanvasLink) => `${link.rule}:${link.source}:${link.target}`

// Shows the proposed canvas with removed items kept visible and marked, so a reviewer sees every effect.
export function previewChanges(current: CanvasModel, proposed: CanvasModel): CanvasPreview {
  const resources = new Map<string, ChangeKind>()
  const links = new Map<string, ChangeKind>()
  const currentResources = new Map(current.resources.map(resource => [resource.id, resource]))
  const proposedIds = new Set(proposed.resources.map(resource => resource.id))
  for (const resource of proposed.resources) {
    const before = currentResources.get(resource.id)
    if (!before) resources.set(resource.id, 'added')
    else if (before.module !== resource.module || before.version !== resource.version || !same(before.params, resource.params) || before.deploymentName !== resource.deploymentName) resources.set(resource.id, 'changed')
  }
  const removedResources: CanvasResource[] = current.resources.filter(resource => !proposedIds.has(resource.id))
  for (const resource of removedResources) resources.set(resource.id, 'removed')

  const currentLinks = new Map(current.links.map(link => [linkKey(link), link]))
  const proposedKeys = new Set(proposed.links.map(linkKey))
  const merged: CanvasLink[] = []
  for (const link of proposed.links) {
    const before = currentLinks.get(linkKey(link))
    const id = link.id
    if (!before) links.set(id, 'added')
    else if (!same(before.settings, link.settings)) links.set(id, 'changed')
    merged.push(link)
  }
  const removedLinks = current.links.filter(link => !proposedKeys.has(linkKey(link)))
  for (const link of removedLinks) {
    let id = link.id
    for (let index = 2; merged.some(item => item.id === id); index++) id = `${link.id}-${index}`
    merged.push({ ...link, id })
    links.set(id, 'removed')
  }
  const kinds = [...Array.from(resources.values()), ...Array.from(links.values())]
  const count = (kind: ChangeKind) => kinds.filter(item => item === kind).length
  return {
    model: { ...proposed, resources: [...proposed.resources, ...removedResources], links: merged },
    resources,
    links,
    summary: { added: count('added'), changed: count('changed'), removed: count('removed') },
  }
}
