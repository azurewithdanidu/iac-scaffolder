import type { CanvasModel } from './model'
import { groupKey } from './parameters'

const camelId = (name: string) => {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean)
  const joined = words.map((word, index) => index ? word[0].toUpperCase() + word.slice(1) : word.toLowerCase()).join('')
  const base = /^[A-Za-z_]/.test(joined) ? joined : `rg${joined}`
  return `${base.slice(0, 30)}Rg`
}

export function addResourceGroup(model: CanvasModel, name: string): CanvasModel {
  const taken = new Set([...model.resources.map(resource => resource.id), ...(model.resourceGroups ?? []).map(group => group.id)])
  const base = camelId(name)
  let id = base
  for (let index = 2; taken.has(id); index++) id = `${base}${index}`
  const groups = [...(model.resourceGroups ?? []), { id, name }]
  // The first group becomes the home of every module that has none yet.
  return {
    ...model, resourceGroups: groups,
    resources: model.resources.map(resource => resource.resourceGroup ? resource : { ...resource, resourceGroup: groups[0].id }),
  }
}

export function renameResourceGroup(model: CanvasModel, id: string, name: string): CanvasModel {
  return { ...model, resourceGroups: (model.resourceGroups ?? []).map(group => group.id === id ? { ...group, name } : group) }
}

export function removeResourceGroup(model: CanvasModel, id: string): CanvasModel {
  const key = groupKey(id)
  const remaining = (model.resourceGroups ?? []).filter(group => group.id !== id)
  return {
    ...model,
    resourceGroups: remaining,
    resources: model.resources.map(resource => resource.resourceGroup === id ? { ...resource, resourceGroup: remaining[0]?.id } : resource),
    ...(model.parameterSets ? { parameterSets: model.parameterSets.map(set => ({ ...set, values: Object.fromEntries(Object.entries(set.values).filter(([name]) => name !== key)) })) } : {}),
  }
}

export function setDeploymentScope(model: CanvasModel, scope: 'resourceGroup' | 'subscription'): CanvasModel {
  if (scope === 'resourceGroup') {
    const rest = { ...model }
    delete rest.scope
    return rest
  }
  const next: CanvasModel = { ...model, scope }
  return next.resourceGroups?.length ? { ...next, resources: next.resources.map(resource => resource.resourceGroup ? resource : { ...resource, resourceGroup: next.resourceGroups?.[0].id }) } : next
}
