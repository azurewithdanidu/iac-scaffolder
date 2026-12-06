import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ModuleSchema } from '../src/lib/avm/schema'
import { generateBicep, renderValue } from '../src/lib/canvas/generate'
import { importBicep } from '../src/lib/canvas/import'
import { createLink, linkManagedParameters, linkOptions } from '../src/lib/canvas/links'
import type { CanvasModel, CanvasResource } from '../src/lib/canvas/model'
import { validateCanvas } from '../src/lib/canvas/validate'
import { setManagedModule } from '../src/lib/iac-builder'

const at = { x: 0, y: 0 }
const resource = (id: string, module: string, params: CanvasResource['params'] = {}): CanvasResource => ({ id, module, version: '1.0.0', deploymentName: id, position: at, params })
const schema = (module: string, parameters: Array<Partial<ModuleSchema['parameters'][number]> & { name: string }>, extra: Partial<ModuleSchema> = {}): ModuleSchema => ({
  module, version: '1.0.0', title: module, description: '', outputs: [], roles: [],
  parameters: parameters.map(parameter => ({ type: 'string', secure: false, requirement: 'optional', description: '', hasDefault: false, ...parameter })),
  ...extra,
})
const schemas = new Map<string, ModuleSchema>([
  ['avm/res/network/virtual-network@1.0.0', schema('avm/res/network/virtual-network', [{ name: 'name', requirement: 'required' }, { name: 'addressPrefixes', type: 'array', requirement: 'conditional', description: 'Required if `ipamPoolPrefixAllocations` is empty.' }, { name: 'ipamPoolPrefixAllocations', type: 'array', requirement: 'conditional', description: 'Required if `addressPrefixes` is empty.' }, { name: 'subnets', type: 'array' }, { name: 'roleAssignments', type: 'array' }], { roles: ['Network Contributor'] })],
  ['avm/res/storage/storage-account@1.0.0', schema('avm/res/storage/storage-account', [{ name: 'name', requirement: 'required' }, { name: 'privateEndpoints', type: 'array' }, { name: 'publicNetworkAccess', allowedValues: ['Enabled', 'Disabled'] }, { name: 'roleAssignments', type: 'array' }, { name: 'sku', allowedValues: ['Standard_LRS', 'Standard_GRS'] }, { name: 'adminKey', secure: true }], { roles: ['Owner', 'Storage Blob Data Reader'] })],
  ['avm/res/operational-insights/workspace@1.0.0', schema('avm/res/operational-insights/workspace', [{ name: 'name', requirement: 'required' }])],
  ['avm/res/web/site@1.0.0', schema('avm/res/web/site', [{ name: 'name', requirement: 'required' }, { name: 'kind', requirement: 'required' }, { name: 'privateEndpoints', type: 'array' }, { name: 'virtualNetworkSubnetResourceId' }, { name: 'managedIdentities', type: 'object' }, { name: 'diagnosticSettings', type: 'array' }, { name: 'siteConfig', type: 'object', hasDefault: true }], { outputs: [{ name: 'systemAssignedMIPrincipalId', type: 'string', nullable: true }] })],
])
const schemaFor = (item: CanvasResource) => schemas.get(`${item.module}@${item.version}`)

function design(): CanvasModel {
  return {
    schemaVersion: 1, customCode: '', dnsZoneModuleVersion: '0.8.1', links: [],
    resources: [
      resource('vnet', 'avm/res/network/virtual-network', { name: { mode: 'value', value: 'vnet' }, addressPrefixes: { mode: 'value', value: ['10.1.0.0/16'] } }),
      resource('storage', 'avm/res/storage/storage-account', { name: { mode: 'value', value: 'st' } }),
      resource('app', 'avm/res/web/site', { name: { mode: 'value', value: 'app' }, kind: { mode: 'value', value: 'app' } }),
    ],
  }
}

test('link options come from module capabilities and links create sensible defaults', () => {
  const model = design()
  const [vnet, storage, app] = model.resources
  assert.deepEqual(linkOptions(storage, vnet, schemaFor).map(option => [option.rule, option.source, option.target]), [['private-endpoint', 'storage', 'vnet']])
  assert.deepEqual(linkOptions(vnet, app, schemaFor).map(option => option.rule).sort(), ['private-endpoint', 'vnet-integration'])
  assert.deepEqual(linkOptions(storage, app, schemaFor).map(option => [option.rule, option.source, option.target]), [['role-assignment', 'app', 'storage']])
  assert.deepEqual(linkOptions(storage, storage, schemaFor), [])

  const endpoint = createLink(model, linkOptions(storage, vnet, schemaFor)[0], schemaFor)
  assert.equal(endpoint.rule, 'private-endpoint')
  assert.deepEqual(endpoint.settings, { subnet: { name: 'snet-private-endpoints', addressPrefix: '10.1.1.0/24' }, service: 'blob', dns: { mode: 'create', zone: 'privatelink.blob.core.windows.net' }, disablePublicAccess: true })
  model.links.push(endpoint)
  const integration = createLink(model, { rule: 'vnet-integration', source: 'app', target: 'vnet' }, schemaFor)
  assert.deepEqual(integration.settings, { subnet: { name: 'snet-app-integration', addressPrefix: '10.1.2.0/24' } })
  const role = createLink(model, { rule: 'role-assignment', source: 'app', target: 'storage' }, schemaFor)
  assert.deepEqual(role.settings, { role: 'Storage Blob Data Reader', principalOutput: 'systemAssignedMIPrincipalId', principalNullable: true })
})

test('links generate private endpoints, delegated subnets, shared DNS zones and role assignments', () => {
  const model = design()
  model.resources.push(resource('vault', 'avm/res/key-vault/vault', { name: { mode: 'value', value: 'kv' } }))
  model.links = [
    { id: 'pe-storage', rule: 'private-endpoint', source: 'storage', target: 'vnet', settings: { subnet: { name: 'snet-pe', addressPrefix: '10.1.1.0/24' }, service: 'blob', dns: { mode: 'create', zone: 'privatelink.blob.core.windows.net' }, disablePublicAccess: true } },
    { id: 'pe-vault', rule: 'private-endpoint', source: 'vault', target: 'vnet', settings: { subnet: { name: 'snet-pe' }, service: 'vault', dns: { mode: 'existing', zoneResourceId: '/subscriptions/1/resourceGroups/dns/providers/Microsoft.Network/privateDnsZones/privatelink.vaultcore.azure.net' }, disablePublicAccess: false } },
    { id: 'integration', rule: 'vnet-integration', source: 'app', target: 'vnet', settings: { subnet: { name: 'snet-app', addressPrefix: '10.1.2.0/24' } } },
    { id: 'access', rule: 'role-assignment', source: 'app', target: 'storage', settings: { role: 'Storage Blob Data Reader', principalOutput: 'systemAssignedMIPrincipalId', principalNullable: true } },
  ]
  const result = generateBicep(model)
  assert.deepEqual(result.issues, [])
  const content = result.content
  assert.equal(generateBicep(JSON.parse(JSON.stringify(model))).content, content)
  assert.match(content, /subnets: \[\n\s+\{\n\s+addressPrefix: '10\.1\.1\.0\/24'\n\s+name: 'snet-pe'\n\s+\}\n\s+\{\n\s+addressPrefix: '10\.1\.2\.0\/24'\n\s+delegation: 'Microsoft\.Web\/serverFarms'\n\s+name: 'snet-app'/)
  assert.match(content, /subnetResourceId: '\$\{vnet\.outputs\.resourceId\}\/subnets\/snet-pe'/)
  assert.match(content, /privateDnsZoneResourceId: dns_privatelink_blob_core_windows_net\.outputs\.resourceId/)
  assert.match(content, /name: 'privatelink\.blob\.\$\{environment\(\)\.suffixes\.storage\}'/)
  assert.match(content, /privateDnsZoneResourceId: '\/subscriptions\/1\/resourceGroups\/dns\/providers\/Microsoft\.Network\/privateDnsZones\/privatelink\.vaultcore\.azure\.net'/)
  assert.match(content, /publicNetworkAccess: 'Disabled'/)
  assert.match(content, /principalId: app\.outputs\.systemAssignedMIPrincipalId!/)
  assert.match(content, /managedIdentities: \{\n\s+systemAssigned: true/)
  assert.match(content, /virtualNetworkSubnetResourceId: '\$\{vnet\.outputs\.resourceId\}\/subnets\/snet-app'/)
  assert.equal(content.match(/module dns_/g)?.length, 1)
  assert.equal(result.ranges.find(range => range.target === 'storage')?.start, content.split('\n').indexOf("module storage 'br/public:avm/res/storage/storage-account:1.0.0' = {") + 1)
  assert.deepEqual(Array.from(linkManagedParameters(model, 'storage').keys()).sort(), ['privateEndpoints', 'publicNetworkAccess', 'roleAssignments'])
})

test('link conflicts and unsafe merges are reported instead of producing silent changes', () => {
  const model = design()
  model.resources[0].params.subnets = { mode: 'expression', expression: 'mySubnets' }
  model.links = [{ id: 'pe', rule: 'private-endpoint', source: 'storage', target: 'vnet', settings: { subnet: { name: 'snet', addressPrefix: '10.1.1.0/24' }, service: 'blob', dns: { mode: 'none' }, disablePublicAccess: false } }]
  assert.match(generateBicep(model).issues[0].message, /expression/)

  const shared = design()
  shared.links = [
    { id: 'pe', rule: 'private-endpoint', source: 'storage', target: 'vnet', settings: { subnet: { name: 'snet', addressPrefix: '10.1.1.0/24' }, dns: { mode: 'none' }, disablePublicAccess: false } },
    { id: 'vi', rule: 'vnet-integration', source: 'app', target: 'vnet', settings: { subnet: { name: 'snet' } } },
    { id: 'missing', rule: 'private-endpoint', source: 'app', target: 'vnet', settings: { subnet: { name: 'nowhere' }, dns: { mode: 'create', zone: 'privatelink.azurewebsites.net' }, disablePublicAccess: false } },
    { id: 'gone', rule: 'role-assignment', source: 'app', target: 'deleted', settings: { role: 'Reader', principalOutput: 'systemAssignedMIPrincipalId', principalNullable: true } },
  ]
  shared.dnsZoneModuleVersion = undefined
  shared.customCode = 'resource storage \'Microsoft.Storage/storageAccounts@2023-01-01\' existing = {\n  name: \'x\'\n}'
  const messages = generateBicep(shared).issues.map(issue => `${issue.target}: ${issue.message}`)
  assert.ok(messages.some(message => /^vi: .*both private endpoints and VNet integration/.test(message)))
  assert.ok(messages.some(message => /^missing: Subnet nowhere does not exist/.test(message)))
  assert.ok(messages.some(message => /^gone: .*no longer exists/.test(message)))
  assert.ok(messages.some(message => /^dns: /.test(message)))
  assert.ok(messages.some(message => /^custom: .*declares storage/.test(message)))
})

test('Bicep values are escaped and custom code is preserved after generated modules', () => {
  assert.equal(renderValue("it's ${secret}\\path\nnext"), "'it\\'s \\${secret}\\\\path\\nnext'")
  assert.equal(renderValue({ 'needs-quote': true, plain: [1, null] }), "{\n  'needs-quote': true\n  plain: [\n    1\n    null\n  ]\n}")
  const model = design()
  model.customCode = "targetScope = 'resourceGroup'\nparam env string"
  const content = generateBicep(model).content
  assert.equal(content.match(/targetScope/g)?.length, 1)
  assert.ok(content.trimEnd().endsWith("// Custom Bicep preserved by CloudBlueprint\ntargetScope = 'resourceGroup'\nparam env string"))
})

test('canvas validation checks required, conditional, typed, allowed, secure and unknown parameters', () => {
  const model = design()
  model.resources[1].params = {
    sku: { mode: 'value', value: 'Premium_ZRS' },
    adminKey: { mode: 'value', value: 'plain-text' },
    retired: { mode: 'value', value: true },
    publicNetworkAccess: { mode: 'value', value: 5 },
  }
  model.resources[2].params.kind = { mode: 'value', value: '' }
  const issues = validateCanvas(model, schemas)
  const find = (target: string, parameter: string) => issues.find(issue => issue.target === target && issue.parameter === parameter)
  assert.equal(find('storage', 'name')?.message, 'name is required.')
  assert.match(find('storage', 'sku')?.message ?? '', /one of: Standard_LRS, Standard_GRS/)
  assert.match(find('storage', 'adminKey')?.message ?? '', /secure/)
  assert.match(find('storage', 'retired')?.message ?? '', /not a parameter/)
  assert.match(find('storage', 'publicNetworkAccess')?.message ?? '', /must be a string/)
  assert.equal(find('app', 'kind')?.level, 'error')
  assert.equal(find('vnet', 'addressPrefixes'), undefined)
  assert.equal(find('vnet', 'ipamPoolPrefixAllocations'), undefined)
  delete model.resources[0].params.addressPrefixes
  const conditional = validateCanvas(model, schemas).filter(issue => issue.target === 'vnet' && issue.level === 'warning').map(issue => issue.parameter).sort()
  assert.deepEqual(conditional, ['addressPrefixes', 'ipamPoolPrefixAllocations'])

  const linked = design()
  linked.links = [{ id: 'vi', rule: 'vnet-integration', source: 'app', target: 'vnet', settings: { subnet: { name: 'snet', addressPrefix: '10.1.300.0/24' } } }]
  assert.ok(validateCanvas(linked, schemas).some(issue => issue.target === 'vi' && issue.level === 'error'))
  assert.ok(validateCanvas({ ...design(), resources: [resource('unknown', 'avm/res/other/thing')] }, schemas).some(issue => issue.level === 'warning' && /could not be checked/.test(issue.message)))
})

test('existing groups import CloudBlueprint modules and keep other Bicep as custom code', () => {
  const source = setManagedModule(
    setManagedModule("param location string\n", { symbol: 'storage', reference: 'br/public:avm/res/storage/storage-account:0.14.3', deploymentName: 'st', parameters: [{ name: 'name', expression: "'st'" }] }),
    { symbol: 'local', reference: './modules/local.bicep', deploymentName: 'local', parameters: [] },
  )
  const { model, imported } = importBicep(source)
  assert.equal(imported, 1)
  assert.deepEqual(model.resources[0], { id: 'storage', module: 'avm/res/storage/storage-account', version: '0.14.3', deploymentName: 'st', position: { x: 80, y: 80 }, params: { name: { mode: 'expression', expression: "'st'" } } })
  assert.match(model.customCode, /^param location string/)
  assert.match(model.customCode, /module local '\.\/modules\/local\.bicep'/)
  assert.doesNotMatch(model.customCode, /storage-account/)
  assert.deepEqual(importBicep('').model.resources, [])
})

test('previews mark added, changed and removed items and keep removed ones visible', async () => {
  const { previewChanges } = await import('../src/lib/canvas/preview')
  const current = design()
  current.links = [{ id: 'old', rule: 'private-endpoint', source: 'storage', target: 'vnet', settings: { subnet: { name: 'snet', addressPrefix: '10.1.1.0/24' }, service: 'blob', dns: { mode: 'none' }, disablePublicAccess: false } }]
  const proposed: CanvasModel = JSON.parse(JSON.stringify(current))
  proposed.resources = proposed.resources.filter(item => item.id !== 'app')
  proposed.resources[1].params.name = { mode: 'value', value: 'renamed' }
  proposed.resources.push(resource('vault', 'avm/res/key-vault/vault'))
  proposed.links = [{ id: 'new', rule: 'role-assignment', source: 'storage', target: 'vault', settings: { role: 'Reader', principalOutput: 'systemAssignedMIPrincipalId', principalNullable: true } }]
  const preview = previewChanges(current, proposed)
  assert.deepEqual(Object.fromEntries(preview.resources), { storage: 'changed', vault: 'added', app: 'removed' })
  assert.deepEqual(Object.fromEntries(preview.links), { new: 'added', old: 'removed' })
  assert.deepEqual(preview.summary, { added: 2, changed: 1, removed: 2 })
  assert.deepEqual(preview.model.resources.map(item => item.id), ['vnet', 'storage', 'vault', 'app'])
  assert.equal(current.resources.length, 3)
  assert.equal(previewChanges(current, current).summary.added + previewChanges(current, current).summary.removed, 0)
})

test('auto-arrange layers resources by link direction without changing the design', async () => {
  const { autoArrange } = await import('../src/lib/canvas/layout')
  const model = design()
  model.customCode = 'param x string'
  model.links = [
    { id: 'a', rule: 'private-endpoint', source: 'storage', target: 'vnet', settings: { subnet: { name: 's' }, dns: { mode: 'none' }, disablePublicAccess: false } },
    { id: 'b', rule: 'vnet-integration', source: 'app', target: 'vnet', settings: { subnet: { name: 's2' } } },
    { id: 'loop', rule: 'role-assignment', source: 'vnet', target: 'app', settings: { role: 'Reader', principalOutput: 'x', principalNullable: false } },
  ]
  const arranged = autoArrange(model)
  const at = Object.fromEntries(arranged.resources.map(item => [item.id, item.position]))
  assert.ok(at.vnet.x > at.storage.x && at.vnet.x > at.app.x)
  assert.notDeepEqual(at.storage, at.app)
  assert.equal(arranged.customPosition?.x, 80)
  assert.deepEqual({ ...arranged, resources: [], customPosition: undefined }, { ...model, resources: [], customPosition: undefined })
  assert.deepEqual(model.resources.map(item => item.position), [at, at, at].map(() => ({ x: 0, y: 0 })))
})

test('diagnostic settings link sends a resource to a Log Analytics workspace', () => {
  const model = design()
  model.resources.push(resource('logs', 'avm/res/operational-insights/workspace', { name: { mode: 'value', value: 'log' } }))
  const [, , app, logs] = model.resources
  assert.deepEqual(linkOptions(app, logs, schemaFor).map(option => [option.rule, option.source, option.target]), [['diagnostic-settings', 'app', 'logs']])
  model.links.push(createLink(model, { rule: 'diagnostic-settings', source: 'app', target: 'logs' }, schemaFor))
  assert.equal(linkManagedParameters(model, 'app').get('diagnosticSettings'), 'Send diagnostics')
  const generated = generateBicep(model)
  assert.deepEqual(generated.issues, [])
  assert.match(generated.content, /workspaceResourceId: logs\.outputs\.resourceId/)
  assert.match(generated.content, /categoryGroup: 'allLogs'/)
})
