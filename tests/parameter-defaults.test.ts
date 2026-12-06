import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ModuleParameter, ModuleSchema } from '../src/lib/avm/schema'
import { generateBicep } from '../src/lib/canvas/generate'
import { newCanvas, type CanvasModel, type CanvasResource } from '../src/lib/canvas/model'
import { addParameterSet, applySet, commitResourceParameter, deleteParameterSet, makePrimary, setParameterValue, sourceIn, valueIn } from '../src/lib/canvas/parameters'

const parameter = (name: string, extra: Partial<ModuleParameter> = {}): ModuleParameter => ({ name, type: 'string', secure: false, requirement: 'optional', description: `${name} description.`, hasDefault: false, ...extra })
const storage: ModuleSchema = {
  module: 'avm/res/storage/storage-account', version: '1.0.0', title: 'Storage', description: '', outputs: [], roles: [],
  parameters: [
    parameter('name', { requirement: 'required' }),
    parameter('skuName', { hasDefault: true, defaultValue: 'Standard_LRS' }),
    parameter('location', { hasDefault: true, defaultValue: '[resourceGroup().location]' }),
    parameter('tags', { type: 'object', nullable: true }),
    parameter('networkAcls', { type: 'object', hasDefault: true, defaultValue: { bypass: 'AzureServices', defaultAction: 'Deny', ipRules: [] } }),
    parameter('count', { type: 'int', hasDefault: true, defaultValue: 3 }),
    parameter('enabled', { type: 'bool', hasDefault: true, defaultValue: true }),
    parameter('computed', { hasDefault: true, defaultValue: "[format('{0}', 'x')]" }),
    parameter('adminSecret', { secure: true }),
  ],
}
const schemaFor = (resource: CanvasResource) => resource.module === storage.module ? storage : undefined
const at = { x: 0, y: 0 }
const design = (params: CanvasResource['params'] = { name: { mode: 'value', value: 'stdev001' } }): CanvasModel => ({
  ...newCanvas(), resources: [{ id: 'storage', module: storage.module, version: '1.0.0', deploymentName: 'storage', position: at, params }],
})
const generate = (model: CanvasModel) => generateBicep(model, { schemaFor })

test('every module parameter is declared with the module default, and the parameter file lists only what is set', () => {
  const generated = generate(design())
  assert.deepEqual(generated.issues, [])
  const text = generated.content
  assert.match(text, /@description\('storage: name - name description\.'\)\nparam storageName string\n/)
  assert.match(text, /param storageSkuName string = 'Standard_LRS'/)
  assert.match(text, /param storageLocation string = resourceGroup\(\)\.location/)
  assert.match(text, /param storageTags object\?\n/)
  assert.match(text, /param storageNetworkAclsBypass string = 'AzureServices'/)
  assert.match(text, /param storageNetworkAclsDefaultAction string = 'Deny'/)
  assert.match(text, /param storageNetworkAclsIpRules array = \[\]/)
  assert.match(text, /param storageCount int = 3/)
  assert.match(text, /param storageEnabled bool = true/)
  assert.doesNotMatch(text, /storageComputed|storageAdminSecret/)
  assert.match(text, /skuName: storageSkuName/)
  assert.match(text, /location: storageLocation/)
  assert.match(text, /tags: storageTags/)
  assert.match(text, /networkAcls: \{\n\s+bypass: storageNetworkAclsBypass\n\s+defaultAction: storageNetworkAclsDefaultAction\n\s+ipRules: storageNetworkAclsIpRules\n\s+\}/)
  assert.doesNotMatch(text, /computed:/)
  assert.equal(generated.parameterFiles[0].content.split('\n').filter(line => line.startsWith('param ')).join('\n'), "param storageName = 'stdev001'")
})

test('a required value that is not set is declared without a default and flagged as missing', () => {
  const model = design({})
  const generated = generate(model)
  const name = generated.parameters.find(item => item.symbol === 'storageName')
  assert.ok(name && !name.explicit && name.defaultValue === undefined && !name.nullable)
  assert.equal(sourceIn(model, name, 'default'), 'missing')
  assert.equal(valueIn(model, name, 'default'), undefined)
  assert.equal(generated.parameterFiles[0].content.includes('storageName'), false)
  assert.equal(sourceIn(model, generated.parameters.find(item => item.symbol === 'storageSkuName') as never, 'default'), 'default')
  assert.equal(sourceIn(model, generated.parameters.find(item => item.symbol === 'storageTags') as never, 'default'), 'optional')
})

test('overriding a default in the primary file makes the whole parameter explicit; other files can override on their own', () => {
  let model = addParameterSet(design(), { name: 'prod' }).model
  const declared = generate(model).parameters
  const item = (symbol: string) => declared.find(entry => entry.symbol === symbol) as NonNullable<(typeof declared)[number]>
  model = setParameterValue(model, 'default', item('storageNetworkAclsBypass'), 'None')
  assert.deepEqual(model.resources[0].params.networkAcls, { mode: 'value', value: { bypass: 'None', defaultAction: 'Deny', ipRules: [] } })
  model = setParameterValue(model, 'prod', item('storageCount'), 9)
  model = setParameterValue(model, 'prod', item('storageLocation'), 'australiaeast')
  const files = generate(model).parameterFiles
  const lines = (index: number) => files[index].content.split('\n').filter(line => line.startsWith('param '))
  assert.ok(lines(0).includes("param storageNetworkAclsBypass = 'None'"))
  assert.equal(lines(0).some(line => line.startsWith('param storageCount')), false)
  assert.ok(lines(1).includes('param storageCount = 9'))
  assert.ok(lines(1).includes("param storageLocation = 'australiaeast'"))
  assert.ok(lines(1).includes("param storageNetworkAclsBypass = 'None'"))
  assert.equal(lines(0).some(line => line.startsWith('param storageLocation')), false)
})

test('a card edit in a non-primary file overrides only the leaves that changed from the default', () => {
  let model = addParameterSet(design(), { name: 'prod' }).model
  const declared = generate(model).parameters
  const defaultOf = (id: string, name: string) => name === 'networkAcls' ? { bypass: 'AzureServices', defaultAction: 'Deny', ipRules: [] } : undefined
  model = commitResourceParameter(model, 'storage', 'networkAcls', { mode: 'value', value: { bypass: 'AzureServices', defaultAction: 'Allow', ipRules: [] } }, 'prod', { declared, defaultOf })
  assert.equal(model.resources[0].params.networkAcls, undefined)
  assert.equal(model.parameterSets?.[1].values['storage.networkAcls.defaultAction'], 'Allow')
  assert.equal('storage.networkAcls.bypass' in (model.parameterSets?.[1].values ?? {}), false)
  assert.equal('storage.networkAcls.ipRules' in (model.parameterSets?.[1].values ?? {}), false)
  const view = applySet(model, 'prod', generate(model).parameters)
  assert.deepEqual(view.resources[0].params.networkAcls, { mode: 'value', value: { bypass: 'AzureServices', defaultAction: 'Allow', ipRules: [] } })
})

test('making a file primary or deleting the primary keeps every file effective values', () => {
  let model = addParameterSet(design(), { name: 'prod' }).model
  let declared = generate(model).parameters
  const item = (symbol: string) => declared.find(entry => entry.symbol === symbol) as NonNullable<(typeof declared)[number]>
  model = setParameterValue(model, 'prod', item('storageCount'), 9)
  model = setParameterValue(model, 'prod', item('storageSkuName'), 'Premium_LRS')
  const effective = (current: CanvasModel) => {
    const list = generate(current).parameters
    return Object.fromEntries((current.parameterSets ?? []).map(set => [set.id, Object.fromEntries(list.map(entry => [entry.symbol, valueIn(current, entry, set.id)]))]))
  }
  const before = effective(model)
  declared = generate(model).parameters
  const promoted = makePrimary(model, 'prod', declared)
  assert.equal(promoted.parameterSets?.[0].id, 'prod')
  assert.deepEqual(effective(promoted), before)
  const removed = deleteParameterSet(promoted, 'prod', generate(promoted).parameters)
  assert.deepEqual(removed.parameterSets?.map(set => set.id), ['default'])
  assert.deepEqual(effective(removed).default, before.default)
})

test('a template stays under the 256 parameter limit by making the last resources compact', () => {
  const big: ModuleSchema = { ...storage, module: 'avm/res/big/module', parameters: [parameter('name', { requirement: 'required' }), ...Array.from({ length: 120 }, (_, index) => parameter(`option${index}`, { hasDefault: true, defaultValue: `v${index}` }))] }
  const lookup = (resource: CanvasResource) => resource.module === big.module ? big : undefined
  const resources: CanvasResource[] = ['a', 'b', 'c'].map(id => ({ id, module: big.module, version: '1.0.0', deploymentName: id, position: at, params: { name: { mode: 'value' as const, value: id }, option5: { mode: 'value' as const, value: 'changed' } } }))
  const generated = generateBicep({ ...newCanvas(), resources }, { schemaFor: lookup })
  assert.deepEqual(generated.compactResources, ['c'])
  assert.ok(generated.parameters.length <= 256)
  assert.match(generated.content, /param aOption7 string = 'v7'/)
  assert.doesNotMatch(generated.content, /cOption7/)
  assert.match(generated.parameterFiles[0].content, /param cOption5 = 'changed'/)
})

test('saving needs module details: strict generation reports a resource whose module could not be loaded', () => {
  const model = design()
  assert.deepEqual(generateBicep(model, { schemaFor: () => undefined }).issues, [])
  assert.match(generateBicep(model, { schemaFor: () => undefined, strict: true }).issues[0].message, /could not be loaded/)
})

test('subscription scope declares existing resource groups, scopes modules to them and edits their names per file', () => {
  const model: CanvasModel = {
    ...design(), scope: 'subscription', resourceGroups: [{ id: 'appRg', name: 'rg-app' }],
    resources: [{ ...design().resources[0], resourceGroup: 'appRg' }],
  }
  const generated = generate(model)
  assert.deepEqual(generated.issues, [])
  assert.match(generated.content, /targetScope = 'subscription'/)
  assert.match(generated.content, /param appRgName string\n/)
  assert.match(generated.content, /resource appRg 'Microsoft\.Resources\/resourceGroups@2022-09-01' existing = \{\n  name: appRgName\n\}/)
  assert.match(generated.content, /module storage .*= \{\n  name: 'storage'\n  scope: appRg\n/)
  assert.doesNotMatch(generated.content, /resourceGroup\(\)\.location|location: storageLocation/)
  assert.match(generated.parameterFiles[0].content, /param appRgName = 'rg-app'/)

  const withProd = addParameterSet(model, { name: 'prod' }).model
  const edited = setParameterValue(withProd, 'prod', 'rg:appRg', 'rg-prod')
  assert.match(generate(edited).parameterFiles[1].content, /param appRgName = 'rg-prod'/)
  assert.equal(generate(setParameterValue(edited, 'default', 'rg:appRg', 'rg-new')).parameterFiles[0].content.includes("param appRgName = 'rg-new'"), true)

  const unplaced = generate({ ...model, resources: [design().resources[0]] })
  assert.match(unplaced.issues[0].message, /Choose a resource group/)
})
