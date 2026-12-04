import type { ModuleSchema } from '../avm/schema'
import type { CanvasLink, CanvasModel, CanvasResource, LinkRule } from './model'

export const vnetModule = 'avm/res/network/virtual-network'
export const dnsZoneModule = 'avm/res/network/private-dns-zone'
export const workspaceModule = 'avm/res/operational-insights/workspace'
export const appServiceDelegation = 'Microsoft.Web/serverFarms'

// Well-known private link group IDs and DNS zones for Azure public cloud.
export const privateLinkServices: Record<string, Record<string, string>> = {
  'avm/res/storage/storage-account': {
    blob: 'privatelink.blob.core.windows.net',
    file: 'privatelink.file.core.windows.net',
    queue: 'privatelink.queue.core.windows.net',
    table: 'privatelink.table.core.windows.net',
    dfs: 'privatelink.dfs.core.windows.net',
    web: 'privatelink.web.core.windows.net',
  },
  'avm/res/key-vault/vault': { vault: 'privatelink.vaultcore.azure.net' },
  'avm/res/web/site': { sites: 'privatelink.azurewebsites.net' },
  'avm/res/container-registry/registry': { registry: 'privatelink.azurecr.io' },
  'avm/res/sql/server': { sqlServer: 'privatelink.database.windows.net' },
  'avm/res/document-db/database-account': { Sql: 'privatelink.documents.azure.com' },
}

export const ruleInfo: Record<LinkRule, { label: string; description: string }> = {
  'private-endpoint': { label: 'Private endpoint', description: 'Connects the resource privately through a subnet in the virtual network.' },
  'vnet-integration': { label: 'VNet integration', description: 'Routes the app’s outbound traffic through a delegated subnet.' },
  'diagnostic-settings': { label: 'Send diagnostics', description: 'Sends the resource’s logs and metrics to a Log Analytics workspace.' },
  'role-assignment': { label: 'Managed identity access', description: 'Enables a system-assigned identity and grants it a role on the target.' },
}

const privilegedRoles = new Set(['Owner', 'Contributor', 'User Access Administrator', 'Role Based Access Control Administrator'])
const preferredRoles = ['Key Vault Secrets User', 'Storage Blob Data Reader', 'AcrPull', 'Reader']

export interface LinkOption { rule: LinkRule; source: string; target: string }

type SchemaLookup = (resource: CanvasResource) => ModuleSchema | undefined
const hasParameter = (schema: ModuleSchema | undefined, name: string) => !!schema?.parameters.some(parameter => parameter.name === name)

export function linkOptions(first: CanvasResource, second: CanvasResource, schemaFor: SchemaLookup): LinkOption[] {
  if (first.id === second.id) return []
  const options: LinkOption[] = []
  for (const [service, network] of [[first, second], [second, first]]) {
    if (network.module !== vnetModule || service.module === vnetModule) continue
    const schema = schemaFor(service)
    if (hasParameter(schema, 'privateEndpoints')) options.push({ rule: 'private-endpoint', source: service.id, target: network.id })
    if (hasParameter(schema, 'virtualNetworkSubnetResourceId')) options.push({ rule: 'vnet-integration', source: service.id, target: network.id })
  }
  for (const [identity, target] of [[first, second], [second, first]]) {
    const identitySchema = schemaFor(identity)
    const targetSchema = schemaFor(target)
    if (hasParameter(identitySchema, 'managedIdentities') && identitySchema?.outputs.some(output => output.name === 'systemAssignedMIPrincipalId') &&
        !!targetSchema && hasParameter(targetSchema, 'roleAssignments') && targetSchema.roles.length > 0 && target.module !== vnetModule) {
      options.push({ rule: 'role-assignment', source: identity.id, target: target.id })
    }
  }
  for (const [source, workspace] of [[first, second], [second, first]]) {
    if (workspace.module === workspaceModule && source.module !== workspaceModule && hasParameter(schemaFor(source), 'diagnosticSettings')) {
      options.push({ rule: 'diagnostic-settings', source: source.id, target: workspace.id })
    }
  }
  return options
}

function subnetValues(network: CanvasResource): Array<{ name?: unknown; addressPrefix?: unknown; delegation?: unknown }> {
  const value = network.params.subnets
  return value?.mode === 'value' && Array.isArray(value.value) ? value.value as Array<{ name?: unknown; addressPrefix?: unknown; delegation?: unknown }> : []
}

export function suggestSubnetPrefix(model: CanvasModel, network: CanvasResource): string | undefined {
  const prefixes = network.params.addressPrefixes
  const first = prefixes?.mode === 'value' && Array.isArray(prefixes.value) ? prefixes.value[0] : undefined
  const match = typeof first === 'string' ? /^(\d{1,3})\.(\d{1,3})\.0\.0\/(1[0-6])$/.exec(first) : null
  if (!match) return undefined
  const used = new Set<string>()
  for (const subnet of subnetValues(network)) if (typeof subnet.addressPrefix === 'string') used.add(subnet.addressPrefix)
  for (const link of model.links) if (link.target === network.id && 'subnet' in link.settings && link.settings.subnet.addressPrefix) used.add(link.settings.subnet.addressPrefix)
  for (let third = 1; third < 255; third++) {
    const candidate = `${match[1]}.${match[2]}.${third}.0/24`
    if (!used.has(candidate)) return candidate
  }
  return undefined
}

function uniqueLinkId(model: CanvasModel, rule: LinkRule, source: string, target: string): string {
  const base = `${rule}-${source}-${target}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 58)
  let id = base
  for (let index = 2; model.links.some(link => link.id === id); index++) id = `${base}-${index}`
  return id
}

export function createLink(model: CanvasModel, option: LinkOption, schemaFor: SchemaLookup): CanvasLink {
  const source = model.resources.find(resource => resource.id === option.source)
  const target = model.resources.find(resource => resource.id === option.target)
  if (!source || !target) throw new Error('Both resources must exist before they can be linked.')
  const id = uniqueLinkId(model, option.rule, option.source, option.target)
  if (option.rule === 'diagnostic-settings') return { id, rule: 'diagnostic-settings', source: source.id, target: target.id, settings: { allLogs: true, allMetrics: true } }
  if (option.rule === 'role-assignment') {
    const roles = schemaFor(target)?.roles ?? []
    const role = preferredRoles.find(item => roles.includes(item)) ?? roles.find(item => !privilegedRoles.has(item)) ?? roles[0] ?? 'Reader'
    const output = schemaFor(source)?.outputs.find(item => item.name === 'systemAssignedMIPrincipalId')
    return { id, rule: 'role-assignment', source: source.id, target: target.id, settings: { role, principalOutput: 'systemAssignedMIPrincipalId', principalNullable: output?.nullable ?? true } }
  }
  const existing = subnetValues(target).find(subnet => typeof subnet.name === 'string' && (option.rule === 'vnet-integration' ? true : !subnet.delegation))
  const prefix = suggestSubnetPrefix(model, target)
  const name = option.rule === 'vnet-integration' ? `snet-${source.id}-integration` : 'snet-private-endpoints'
  const reuse = model.links.find(link => link.rule === 'private-endpoint' && link.target === target.id)
  const subnet = option.rule === 'private-endpoint' && reuse && reuse.rule === 'private-endpoint'
    ? { name: reuse.settings.subnet.name }
    : option.rule === 'private-endpoint' && existing && typeof existing.name === 'string'
      ? { name: existing.name }
      : { name: name.toLowerCase().replace(/[^a-z0-9._-]/g, '-').slice(0, 80), ...(prefix ? { addressPrefix: prefix } : {}) }
  if (option.rule === 'vnet-integration') return { id, rule: 'vnet-integration', source: source.id, target: target.id, settings: { subnet } }
  const services = privateLinkServices[source.module]
  const service = services ? Object.keys(services)[0] : undefined
  return {
    id, rule: 'private-endpoint', source: source.id, target: target.id,
    settings: {
      subnet,
      ...(service ? { service } : {}),
      dns: service && services ? { mode: 'create', zone: services[service] } : { mode: 'none' },
      disablePublicAccess: hasParameter(schemaFor(source), 'publicNetworkAccess'),
    },
  }
}

export function linkManagedParameters(model: CanvasModel, resourceId: string): Map<string, string> {
  const managed = new Map<string, string>()
  for (const link of model.links) {
    const label = ruleInfo[link.rule].label
    if (link.rule === 'private-endpoint' && link.source === resourceId) {
      managed.set('privateEndpoints', label)
      if (link.settings.disablePublicAccess) managed.set('publicNetworkAccess', label)
    }
    if (link.rule === 'vnet-integration' && link.source === resourceId) managed.set('virtualNetworkSubnetResourceId', label)
    if ((link.rule === 'private-endpoint' || link.rule === 'vnet-integration') && link.target === resourceId) managed.set('subnets', `${label} subnets`)
    if (link.rule === 'diagnostic-settings' && link.source === resourceId) managed.set('diagnosticSettings', label)
    if (link.rule === 'role-assignment' && link.source === resourceId) managed.set('managedIdentities', label)
    if (link.rule === 'role-assignment' && link.target === resourceId) managed.set('roleAssignments', label)
  }
  return managed
}
