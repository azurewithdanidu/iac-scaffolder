import type { ModuleSchema } from '../avm/schema'
import { defaultParameterSet, type CanvasLink, type CanvasModel, type JsonValue, type ParameterSet, type ParameterValue, type ResourceOutput } from './model'

export type LeafType = 'string' | 'int' | 'bool' | 'array' | 'object'

// One parameter the generated template declares, with the key its values are stored under.
export interface DeclaredParameter {
  key: string
  symbol: string
  type: LeafType
  secure: boolean
  owner: string
  description: string
  // The design sets this value itself (otherwise the template default applies).
  explicit?: boolean
  // The module's default for this value, written as the parameter's default in main.bicep.
  defaultValue?: JsonValue
  // A default that is a Bicep expression, such as resourceGroup().location.
  defaultExpression?: string
  nullable?: boolean
  // The module's default for the whole parameter this value belongs to; the starting point when a default is first overridden.
  wholeDefault?: JsonValue
  // The value in the primary parameter file: the design's value, else the default.
  primaryValue?: JsonValue
}
export interface Leaf { path: string[]; type: LeafType; value: JsonValue }

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/
const maxDepth = 6
export const maxParametersPerTemplate = 256

const pascal = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const isPlainObject = (value: JsonValue): value is { [key: string]: JsonValue } => typeof value === 'object' && value !== null && !Array.isArray(value)

// Scalars become one parameter each, objects become one parameter per property, and arrays stay whole
// so entries can still be added or removed. Null stays a literal in the template.
function isFlattenable(value: { [key: string]: JsonValue }, depth: number): boolean {
  const keys = Object.keys(value)
  return depth < maxDepth && keys.length > 0 && keys.every(key => identifier.test(key))
}

export function flattenValue(value: JsonValue, path: string[] = []): Leaf[] {
  if (value === null) return []
  if (typeof value === 'string') return [{ path, type: 'string', value }]
  if (typeof value === 'number') return [{ path, type: 'int', value }]
  if (typeof value === 'boolean') return [{ path, type: 'bool', value }]
  if (Array.isArray(value)) return [{ path, type: 'array', value }]
  if (!isFlattenable(value, path.length)) return [{ path, type: 'object', value }]
  return Object.keys(value).sort().flatMap(key => flattenValue(value[key], [...path, key]))
}

// Rebuilds a value with the same shape, replacing every leaf by the result of `leaf`.
export function mapLeaves<T>(value: JsonValue, leaf: (path: string[], original: JsonValue, type: LeafType) => T, path: string[] = []): unknown {
  if (value === null) return null
  const [only] = flattenValue(value, path)
  if (only && only.path.length === path.length && only.path.every((part, index) => part === path[index])) return leaf(path, value, only.type)
  const object = value as { [key: string]: JsonValue }
  return Object.fromEntries(Object.keys(object).sort().map(key => [key, mapLeaves(object[key], leaf, [...path, key])]))
}

export const leafSignature = (leaves: Leaf[]) => leaves.map(item => `${item.path.join('.')}:${item.type}`).join('|')

export const resourceKey = (resourceId: string, parameter: string, path: string[] = []) => [resourceId, parameter, ...path].join('.')
export const resourceSymbol = (resourceId: string, parameter: string, path: string[] = []) => resourceId + [parameter, ...path].map(pascal).join('')
export const groupKey = (groupId: string) => `rg:${groupId}`
export const groupSymbol = (groupId: string) => `${groupId}Name`
export const linkPrefix = (linkId: string) => `link:${linkId}.`
const camelId = (id: string) => {
  const joined = id.split(/[^A-Za-z0-9]+/).filter(Boolean).map((word, index) => index ? pascal(word) : word.charAt(0).toLowerCase() + word.slice(1)).join('')
  return /^[A-Za-z_]/.test(joined) ? joined : `link${pascal(joined)}`
}

export type LinkField = 'subnetName' | 'subnetAddressPrefix' | 'service' | 'dnsZoneResourceId' | 'role'
export const linkFieldLabels: Record<LinkField, string> = {
  subnetName: 'Subnet name', subnetAddressPrefix: 'Subnet address range', service: 'Private link service', dnsZoneResourceId: 'Private DNS zone ID', role: 'Role',
}
export const linkKey = (linkId: string, field: LinkField) => `${linkPrefix(linkId)}${field}`
export const linkSymbol = (linkId: string, field: LinkField) => camelId(linkId) + pascal(field)
export const linkVariable = (linkId: string, suffix: string) => camelId(linkId) + suffix

export function linkLeaves(link: CanvasLink): Array<{ field: LinkField; value: string }> {
  if (link.rule === 'role-assignment') return [{ field: 'role', value: link.settings.role }]
  if (link.rule === 'diagnostic-settings') return []
  const leaves: Array<{ field: LinkField; value: string }> = [{ field: 'subnetName', value: link.settings.subnet.name }]
  if (link.settings.subnet.addressPrefix) leaves.push({ field: 'subnetAddressPrefix', value: link.settings.subnet.addressPrefix })
  if (link.rule === 'private-endpoint') {
    if (link.settings.service) leaves.push({ field: 'service', value: link.settings.service })
    if (link.settings.dns.mode === 'existing') leaves.push({ field: 'dnsZoneResourceId', value: link.settings.dns.zoneResourceId })
  }
  return leaves
}

export function withLinkLeaves(link: CanvasLink, value: (field: LinkField, current: string) => string): CanvasLink {
  if (link.rule === 'role-assignment') return { ...link, settings: { ...link.settings, role: value('role', link.settings.role) } }
  if (link.rule === 'diagnostic-settings') return link
  const subnet = {
    ...link.settings.subnet,
    name: value('subnetName', link.settings.subnet.name),
    ...(link.settings.subnet.addressPrefix ? { addressPrefix: value('subnetAddressPrefix', link.settings.subnet.addressPrefix) } : {}),
  }
  if (link.rule === 'vnet-integration') return { ...link, settings: { ...link.settings, subnet } }
  return {
    ...link,
    settings: {
      ...link.settings,
      subnet,
      ...(link.settings.service ? { service: value('service', link.settings.service) } : {}),
      ...(link.settings.dns.mode === 'existing' ? { dns: { mode: 'existing' as const, zoneResourceId: value('dnsZoneResourceId', link.settings.dns.zoneResourceId) } } : {}),
    },
  }
}

const skeleton = (link: CanvasLink) => JSON.stringify(withLinkLeaves(link, () => ''))

export const secureEnvironmentName = (symbol: string) => symbol.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').toUpperCase()

// ---- parameter sets -------------------------------------------------------------------------

export const hasParameters = (model: CanvasModel) => !!model.parameterSets?.length
export const primarySet = (model: CanvasModel): ParameterSet | undefined => model.parameterSets?.[0]
const indexOfSet = (model: CanvasModel, setId: string) => model.parameterSets?.findIndex(set => set.id === setId) ?? -1

// Every value the base design defines, keyed by parameter key.
export function baseValues(model: CanvasModel): Map<string, { value: JsonValue; type: LeafType }> {
  const values = new Map<string, { value: JsonValue; type: LeafType }>()
  for (const resource of model.resources) {
    for (const [name, parameter] of Object.entries(resource.params)) {
      if (parameter.mode !== 'value') continue
      for (const leaf of flattenValue(parameter.value)) values.set(resourceKey(resource.id, name, leaf.path), { value: leaf.value, type: leaf.type })
    }
  }
  for (const link of model.links) for (const leaf of linkLeaves(link)) values.set(linkKey(link.id, leaf.field), { value: leaf.value, type: 'string' })
  if (model.scope === 'subscription') for (const group of model.resourceGroups ?? []) values.set(groupKey(group.id), { value: group.name, type: 'string' })
  return values
}

// The design as one parameter set sees it: primary values come from the design, others override them.
export function applySet(model: CanvasModel, setId: string | undefined, declared: DeclaredParameter[] = []): CanvasModel {
  const index = setId ? indexOfSet(model, setId) : -1
  if (index <= 0 || !model.parameterSets) return model
  const overrides = model.parameterSets[index].values
  const view = applyExplicit(model, overrides)
  // Overrides of values the design leaves at the template default become explicit values in this file's view.
  return declared.reduce((current, item) => !item.explicit && overrides[item.key] !== undefined && matchesLeaf(overrides[item.key], item.type) ? setLeafInDesign(current, item, overrides[item.key]) : current, view)
}

function applyExplicit(model: CanvasModel, overrides: Record<string, JsonValue>): CanvasModel {
  return {
    ...model,
    ...(model.resourceGroups ? { resourceGroups: model.resourceGroups.map(group => {
      const override = overrides[groupKey(group.id)]
      return typeof override === 'string' ? { ...group, name: override } : group
    }) } : {}),
    resources: model.resources.map(resource => ({
      ...resource,
      params: Object.fromEntries(Object.entries(resource.params).map(([name, parameter]): [string, ParameterValue] => [
        name,
        parameter.mode === 'value'
          ? { mode: 'value', value: mapLeaves(parameter.value, (path, original, type) => {
            const override = overrides[resourceKey(resource.id, name, path)]
            return override !== undefined && matchesLeaf(override, type) ? override : original
          }) as JsonValue }
          : parameter,
      ])),
    })),
    links: model.links.map(link => withLinkLeaves(link, (field, current) => {
      const override = overrides[linkKey(link.id, field)]
      return typeof override === 'string' ? override : current
    })),
  }
}

export function matchesLeaf(value: JsonValue, type: LeafType): boolean {
  if (type === 'string') return typeof value === 'string'
  if (type === 'int') return typeof value === 'number' && Number.isInteger(value)
  if (type === 'bool') return typeof value === 'boolean'
  if (type === 'array') return Array.isArray(value)
  return isPlainObject(value)
}

// The value of a parameter in one file: the file's own override, else the primary file's value (or the template default).
export function valueIn(model: CanvasModel, item: DeclaredParameter, setId: string): JsonValue | undefined {
  const index = indexOfSet(model, setId)
  const override = index > 0 ? model.parameterSets?.[index].values[item.key] : undefined
  return override !== undefined ? override : item.primaryValue
}

export type ValueSource = 'override' | 'set' | 'default' | 'optional' | 'missing'
export function sourceIn(model: CanvasModel, item: DeclaredParameter, setId: string): ValueSource {
  const index = indexOfSet(model, setId)
  if (index > 0 && model.parameterSets?.[index].values[item.key] !== undefined) return 'override'
  if (item.explicit) return 'set'
  if (item.primaryValue !== undefined || item.defaultExpression) return 'default'
  return item.nullable ? 'optional' : 'missing'
}

const mapSets = (model: CanvasModel, update: (set: ParameterSet, index: number) => ParameterSet): CanvasModel =>
  model.parameterSets ? { ...model, parameterSets: model.parameterSets.map(update) } : model

const resourcePrefix = (resourceId: string, parameter?: string) => parameter ? `${resourceId}.${parameter}` : `${resourceId}.`
const belongsTo = (key: string, prefix: string, exact: boolean) => exact ? key === prefix || key.startsWith(`${prefix}.`) : key.startsWith(prefix)

function dropKeys(model: CanvasModel, prefix: string, exact: boolean, keep: Set<string> = new Set()): CanvasModel {
  return mapSets(model, set => ({ ...set, values: Object.fromEntries(Object.entries(set.values).filter(([key]) => !belongsTo(key, prefix, exact) || keep.has(key))) }))
}

export const removeResourceValues = (model: CanvasModel, resourceId: string) => dropKeys(model, resourcePrefix(resourceId), false)
export const removeLinkValues = (model: CanvasModel, linkId: string) => dropKeys(model, linkPrefix(linkId), false)

export function renameResourceValues(model: CanvasModel, from: string, to: string): CanvasModel {
  if (from === to) return model
  return mapSets(model, set => ({
    ...set,
    values: Object.fromEntries(Object.entries(set.values).map(([key, value]) => [key.startsWith(`${from}.`) ? `${to}.${key.slice(from.length + 1)}` : key, value])),
  }))
}

// Applies one edit made while `setId` is selected. Edits in the primary set change the design; edits in
// other sets are stored as that set's own values, unless they change the shape of the design.
export interface CommitOptions {
  declared?: DeclaredParameter[]
  // The module's default for a parameter the design has not set.
  defaultOf?: (resourceId: string, name: string) => JsonValue | undefined
}

export function commitResourceParameter(model: CanvasModel, resourceId: string, name: string, next: ParameterValue | undefined, setId: string | undefined, options: CommitOptions = {}): CanvasModel {
  const withParam = (current: CanvasModel): CanvasModel => ({
    ...current,
    resources: current.resources.map(resource => {
      if (resource.id !== resourceId) return resource
      const params = { ...resource.params }
      if (next) params[name] = next
      else delete params[name]
      return { ...resource, params }
    }),
  })
  const resource = model.resources.find(item => item.id === resourceId)
  if (!resource) return model
  const base = resource.params[name]
  const prefix = resourcePrefix(resourceId, name)
  const index = setId ? indexOfSet(model, setId) : -1
  // A parameter the design has not set still has a shape: the module's default.
  const baseValue = base?.mode === 'value' ? base.value : base ? undefined : options.defaultOf?.(resourceId, name)
  const sameShape = baseValue !== undefined && baseValue !== null && next?.mode === 'value' && leafSignature(flattenValue(baseValue)) === leafSignature(flattenValue(next.value))

  if (index <= 0) {
    if (!next || next.mode !== 'value') return dropKeys(withParam(model), prefix, true)
    const keep = new Set(flattenValue(next.value).map(leaf => resourceKey(resourceId, name, leaf.path)))
    return dropKeys(withParam(model), prefix, true, keep)
  }
  if (!sameShape) return dropKeys(withParam(model), prefix, true)
  const current = applySet(model, setId, options.declared).resources.find(item => item.id === resourceId)?.params[name]
  const currentValue = current?.mode === 'value' ? current.value : current ? undefined : baseValue
  const currentLeaves = new Map(currentValue !== undefined && currentValue !== null ? flattenValue(currentValue).map(leaf => [leaf.path.join('.'), leaf.value] as const) : [])
  const changes: Record<string, JsonValue> = {}
  for (const leaf of flattenValue((next as { value: JsonValue }).value)) {
    if (JSON.stringify(currentLeaves.get(leaf.path.join('.'))) !== JSON.stringify(leaf.value)) changes[resourceKey(resourceId, name, leaf.path)] = leaf.value
  }
  return mapSets(model, (set, position) => position === index ? { ...set, values: { ...set.values, ...changes } } : set)
}

export function commitLink(model: CanvasModel, link: CanvasLink, setId: string | undefined): CanvasModel {
  const replace = (current: CanvasModel, replacement: CanvasLink): CanvasModel => ({ ...current, links: current.links.map(item => item.id === replacement.id ? replacement : item) })
  const base = model.links.find(item => item.id === link.id)
  if (!base) return model
  const index = setId ? indexOfSet(model, setId) : -1
  const baseFields = linkLeaves(base).map(leaf => leaf.field).join()
  const newFields = linkLeaves(link).map(leaf => leaf.field).join()
  if (index <= 0 || skeleton(base) !== skeleton(link) || baseFields !== newFields || base.rule !== link.rule) {
    const keep = new Set(linkLeaves(link).map(leaf => linkKey(link.id, leaf.field)))
    return dropKeys(replace(model, link), linkPrefix(link.id), false, index <= 0 ? keep : new Set())
  }
  const current = new Map(linkLeaves(applySet(model, setId).links.find(item => item.id === link.id) ?? base).map(leaf => [leaf.field, leaf.value]))
  const changes: Record<string, JsonValue> = {}
  for (const leaf of linkLeaves(link)) if (current.get(leaf.field) !== leaf.value) changes[linkKey(link.id, leaf.field)] = leaf.value
  return mapSets(model, (set, position) => position === index ? { ...set, values: { ...set.values, ...changes } } : set)
}

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'set'

export function uniqueSetId(model: CanvasModel, name: string, reserved: string[] = []): string {
  const base = slug(name)
  const taken = new Set([...(model.parameterSets?.map(set => set.id) ?? []), ...reserved])
  let id = base
  for (let index = 2; taken.has(id); index++) id = `${base.slice(0, 36)}-${index}`
  return id
}

// A full copy of every value as `fromId` sees it, so later edits to other sets do not leak into the copy.
export function addParameterSet(model: CanvasModel, input: { name: string; environment?: string; fromId?: string; reserved?: string[]; declared?: DeclaredParameter[] }): { model: CanvasModel; id: string } {
  const sets = model.parameterSets ?? [defaultParameterSet()]
  const withSets = { ...model, parameterSets: sets }
  const source = applySet(withSets, input.fromId ?? sets[0].id, input.declared)
  const values: Record<string, JsonValue> = {}
  for (const [key, entry] of Array.from(baseValues(source))) values[key] = entry.value
  const id = uniqueSetId(withSets, input.name, input.reserved)
  const environment = input.environment?.trim()
  return { id, model: { ...withSets, parameterSets: [...sets, { id, name: id, ...(environment ? { environment } : {}), values }] } }
}

// Renaming changes the file name, so the old file is deleted and the new one written when the group is saved.
export function renameParameterSet(model: CanvasModel, setId: string, input: { name: string; environment?: string; reserved?: string[] }): { model: CanvasModel; id: string } {
  const environment = input.environment?.trim()
  const others = (model.parameterSets ?? []).filter(set => set.id !== setId).map(set => set.id)
  const id = slug(input.name) === setId ? setId : uniqueSetId({ ...model, parameterSets: [] }, input.name, [...others, ...(input.reserved ?? [])])
  return { id, model: mapSets(model, set => set.id === setId ? { id, name: id, ...(environment ? { environment } : {}), values: set.values } : set) }
}

const keyParts = (key: string) => {
  if (key.startsWith('rg:')) return { group: key.slice(3) }
  if (key.startsWith('link:')) {
    const dot = key.indexOf('.')
    return { link: { id: key.slice(5, dot), field: key.slice(dot + 1) } }
  }
  const [resourceId, parameter, ...path] = key.split('.')
  return { resource: { id: resourceId, parameter, path } }
}

function setAtPath(value: JsonValue, path: string[], leaf: JsonValue): JsonValue {
  if (!path.length) return leaf
  if (!isPlainObject(value)) return value
  return { ...value, [path[0]]: setAtPath(value[path[0]], path.slice(1), leaf) }
}

function setLeafInDesign(model: CanvasModel, item: DeclaredParameter, value: JsonValue): CanvasModel {
  const parts = keyParts(item.key)
  if (parts.group !== undefined) {
    if (typeof value !== 'string') return model
    return { ...model, resourceGroups: (model.resourceGroups ?? []).map(group => group.id === parts.group ? { ...group, name: value } : group) }
  }
  if (parts.link) {
    const { id, field } = parts.link
    if (typeof value !== 'string') return model
    return { ...model, links: model.links.map(link => link.id === id ? withLinkLeaves(link, (name, current) => name === field ? value : current) : link) }
  }
  const { id, parameter, path } = parts.resource as { id: string; parameter: string; path: string[] }
  return {
    ...model,
    resources: model.resources.map(resource => {
      if (resource.id !== id) return resource
      const current = resource.params[parameter]
      if (current && current.mode !== 'value') return resource
      // The first time a default is overridden the whole parameter becomes explicit, starting from the module's default.
      const start = current?.mode === 'value' ? current.value : item.wholeDefault
      const next = path.length ? (start === undefined ? undefined : setAtPath(start, path, value)) : value
      if (next === undefined) return resource
      return { ...resource, params: { ...resource.params, [parameter]: { mode: 'value' as const, value: next } } }
    }),
  }
}

// Sets one value as one parameter file sees it. Values in the primary file live in the design itself.
export function setParameterValue(model: CanvasModel, setId: string, target: string | DeclaredParameter, value: JsonValue): CanvasModel {
  const item = typeof target === 'string' ? { key: target } as DeclaredParameter : target
  const index = indexOfSet(model, setId)
  if (index < 0) return model
  if (index > 0) return mapSets(model, (set, position) => position === index ? { ...set, values: { ...set.values, [item.key]: value } } : set)
  return setLeafInDesign(model, item, value)
}

// Gives every non-primary set an explicit value for every key, so changing the primary set cannot alter them.
function pinSets(model: CanvasModel): CanvasModel {
  const base = baseValues(model)
  return mapSets(model, (set, index) => index === 0 ? set : { ...set, values: { ...Object.fromEntries(Array.from(base, ([key, entry]) => [key, entry.value])), ...set.values } })
}

// Gives every file back the values it had before the primary file changed, so no file's output moves.
function preserveValues(model: CanvasModel, before: Map<string, Map<string, JsonValue | undefined>>, declared: DeclaredParameter[]): CanvasModel {
  const base = baseValues(model)
  return mapSets(model, (set, index) => {
    if (index === 0) return set
    const fixes: Record<string, JsonValue> = {}
    for (const item of declared) {
      const wanted = before.get(set.id)?.get(item.key)
      if (wanted === undefined) continue
      const now = set.values[item.key] !== undefined ? set.values[item.key] : base.get(item.key)?.value ?? item.defaultValue
      if (JSON.stringify(now) !== JSON.stringify(wanted)) fixes[item.key] = wanted
    }
    return Object.keys(fixes).length ? { ...set, values: { ...set.values, ...fixes } } : set
  })
}

const snapshot = (model: CanvasModel, declared: DeclaredParameter[]) =>
  new Map((model.parameterSets ?? []).map(set => [set.id, new Map(declared.map(item => [item.key, valueIn(model, item, set.id)]))]))

export function makePrimary(model: CanvasModel, setId: string, declared: DeclaredParameter[] = []): CanvasModel {
  const index = indexOfSet(model, setId)
  if (index <= 0 || !model.parameterSets) return model
  const before = snapshot(model, declared)
  const pinned = pinSets(model)
  const applied = applySet(pinned, setId, declared)
  const target = pinned.parameterSets?.[index] as ParameterSet
  const rest = (pinned.parameterSets ?? []).filter(set => set.id !== setId)
  const demoted: ParameterSet = { ...(pinned.parameterSets as ParameterSet[])[0], values: Object.fromEntries(Array.from(baseValues(pinned), ([key, entry]) => [key, entry.value])) }
  return preserveValues({ ...applied, parameterSets: [{ ...target, values: {} }, demoted, ...rest.slice(1)] }, before, declared)
}

export function deleteParameterSet(model: CanvasModel, setId: string, declared: DeclaredParameter[] = []): CanvasModel {
  const sets = model.parameterSets
  if (!sets || sets.length < 2) return model
  if (sets[0].id === setId) {
    const promoted = makePrimary(model, sets[1].id, declared)
    return { ...promoted, parameterSets: (promoted.parameterSets ?? []).filter(set => set.id !== setId) }
  }
  return { ...model, parameterSets: sets.filter(set => set.id !== setId) }
}

export function defaultOutputs(schema: ModuleSchema): ResourceOutput[] {
  return ['resourceId', 'name'].flatMap(name => {
    const output = schema.outputs.find(item => item.name === name)
    return output ? [{ name, type: output.type, nullable: output.nullable }] : []
  })
}

// Turns on parameters for a group that was saved with inline values.
export function upgradeToParameters(model: CanvasModel, schemaFor: (resource: CanvasModel['resources'][number]) => ModuleSchema | undefined): CanvasModel {
  return {
    ...model,
    parameterSets: model.parameterSets ?? [defaultParameterSet()],
    resources: model.resources.map(resource => {
      const schema = schemaFor(resource)
      return resource.outputs || !schema ? resource : { ...resource, outputs: defaultOutputs(schema) }
    }),
  }
}
