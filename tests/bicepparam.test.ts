import assert from 'node:assert/strict'
import { test } from 'node:test'
import { adoptParameterFile, importParameterFile } from '../src/lib/canvas/adopt'
import { parseBicepParam } from '../src/lib/canvas/bicepparam'
import { generateBicep } from '../src/lib/canvas/generate'
import { newCanvas, type CanvasModel, type CanvasResource } from '../src/lib/canvas/model'
import { addParameterSet, applySet, baseValues, commitResourceParameter, renameParameterSet, setParameterValue } from '../src/lib/canvas/parameters'

const at = { x: 0, y: 0 }
const resource = (id: string, module: string, params: CanvasResource['params']): CanvasResource => ({ id, module, version: '1.0.0', deploymentName: id, position: at, params })

function design(): CanvasModel {
  return {
    ...newCanvas(), dnsZoneModuleVersion: '0.8.1',
    resources: [
      resource('vnet', 'avm/res/network/virtual-network', { name: { mode: 'value', value: 'vnet-dev' }, addressPrefixes: { mode: 'value', value: ['10.1.0.0/16'] } }),
      resource('storage', 'avm/res/storage/storage-account', {
        name: { mode: 'value', value: 'stdev001' }, skuName: { mode: 'value', value: 'Standard_LRS' }, count: { mode: 'value', value: 3 }, hns: { mode: 'value', value: false },
        networkAcls: { mode: 'value', value: { defaultAction: 'Deny', bypass: 'AzureServices' } }, secret: { mode: 'secure', type: 'string' },
      }),
    ],
    links: [{ id: 'pe-storage', rule: 'private-endpoint', source: 'storage', target: 'vnet', settings: { subnet: { name: 'snet-pe', addressPrefix: '10.1.2.0/24' }, service: 'blob', dns: { mode: 'create', zone: 'privatelink.blob.core.windows.net' }, disablePublicAccess: false } }],
  }
}

test('the parser reads the literal subset and reports what it cannot edit', () => {
  const parsed = parseBicepParam(`// header
using '../main.bicep'

param text = 'it\\'s a \\\${value}'   // trailing comment
param count = -4
param on = true
param nothing = null
param list = [
  'a'
  'b', 'c'
  { name: 'x', 'quoted-key': 1 }
]
param obj = {
  defaultAction: 'Deny'
  nested: {
    flag: false
  }
}
/* block */ param empty = []
param fromEnv = readEnvironmentVariable('SECRET')
param joined = 'a' + 'b'
param interpolated = 'x\${other}'
param decimal = 1.5
param multi = '''
raw
'''
param after = 'still parsed'
`)
  assert.equal(parsed.using, '../main.bicep')
  assert.deepEqual(parsed.params, {
    text: "it's a ${value}", count: -4, on: true, nothing: null,
    list: ['a', 'b', 'c', { name: 'x', 'quoted-key': 1 }], obj: { defaultAction: 'Deny', nested: { flag: false } }, empty: [], after: 'still parsed',
  })
  assert.deepEqual(parsed.unsupported.map(item => item.name), ['fromEnv', 'joined', 'interpolated', 'decimal', 'multi'])
})

test('every file the generator writes parses back to the same values', () => {
  let model = addParameterSet(design(), { name: 'prod' }).model
  model = commitResourceParameter(model, 'storage', 'skuName', { mode: 'value', value: "Standard_'GRS" }, 'prod')
  model = commitResourceParameter(model, 'vnet', 'addressPrefixes', { mode: 'value', value: ['10.2.0.0/16', '10.3.0.0/16'] }, 'prod')
  const generated = generateBicep(model)
  for (const file of generated.parameterFiles) {
    const expected = baseValues(applySet(model, file.setId))
    const parsed = parseBicepParam(file.content)
    for (const item of generated.parameters.filter(parameter => !parameter.secure)) assert.deepEqual(parsed.params[item.symbol], expected.get(item.key)?.value, `${file.setId}: ${item.symbol}`)
    assert.deepEqual(parsed.unsupported.map(item => item.name), generated.parameters.filter(parameter => parameter.secure).map(parameter => parameter.symbol))
    // Adopting a file the canvas wrote changes nothing.
    const adopted = adoptParameterFile(model, file.setId, file.content, generated.parameters)
    assert.deepEqual(adopted.changed, [])
    assert.deepEqual(adopted.model, model)
  }
})

test('adopting values edited in the repository updates the primary file and other files separately', () => {
  let model = addParameterSet(design(), { name: 'prod' }).model
  const declared = generateBicep(model).parameters
  const edited = (name: string, value: string) => generateBicep(model).parameterFiles.find(file => file.setId === name)!.content
    .replace(/param storageSkuName = .*/, `param storageSkuName = '${value}'`)
    .replace(/param peStorageSubnetAddressPrefix = .*/, "param peStorageSubnetAddressPrefix = '10.9.2.0/24'")
    .replace(/param storageCount = .*/, 'param storageCount = 7')
    .replace(/param storageNetworkAclsDefaultAction = .*/, "param storageNetworkAclsDefaultAction = 'Allow'")
    .concat("param notDeclared = 1\nparam storageHns = 'yes'\nparam vnetName = toLower('X')\n")

  const primary = adoptParameterFile(model, 'default', edited('default', 'Premium_LRS'), declared)
  assert.deepEqual(primary.changed.sort(), ['peStorageSubnetAddressPrefix', 'storageCount', 'storageNetworkAclsDefaultAction', 'storageSkuName'])
  assert.deepEqual(primary.ignored.map(item => item.name).sort(), ['notDeclared', 'storageHns', 'vnetName'])
  const afterPrimary = primary.model
  assert.deepEqual(afterPrimary.resources[1].params.skuName, { mode: 'value', value: 'Premium_LRS' })
  assert.deepEqual(afterPrimary.resources[1].params.networkAcls, { mode: 'value', value: { defaultAction: 'Allow', bypass: 'AzureServices' } })
  assert.equal(afterPrimary.links[0].rule === 'private-endpoint' && afterPrimary.links[0].settings.subnet.addressPrefix, '10.9.2.0/24')
  assert.equal(afterPrimary.parameterSets?.[1].values['storage.skuName'], 'Standard_LRS')

  const secondary = adoptParameterFile(model, 'prod', edited('prod', 'Standard_ZRS'), declared)
  assert.equal(secondary.model.resources[1].params.skuName.mode === 'value' && secondary.model.resources[1].params.skuName.value, 'Standard_LRS')
  assert.equal(secondary.model.parameterSets?.[1].values['storage.skuName'], 'Standard_ZRS')
  assert.equal(secondary.model.parameterSets?.[1].values['link:pe-storage.subnetAddressPrefix'], '10.9.2.0/24')
  assert.match(generateBicep(secondary.model).parameterFiles[1].content, /param storageSkuName = 'Standard_ZRS'/)
  assert.match(generateBicep(secondary.model).parameterFiles[0].content, /param storageSkuName = 'Standard_LRS'/)
})

test('a parameter file that only exists in the repository can be imported as a new file', () => {
  const model = design()
  const declared = generateBicep(addParameterSet(model, { name: 'x' }).model).parameters
  const text = "using '../main.bicep'\nparam storageSkuName = 'Standard_GZRS'\nparam vnetName = 'vnet-test'\n"
  const imported = importParameterFile(model, { name: 'test', text, declared })
  assert.equal(imported.id, 'test')
  assert.deepEqual(imported.changed.sort(), ['storageSkuName', 'vnetName'])
  assert.deepEqual(imported.model.parameterSets?.map(set => set.id), ['default', 'test'])
  assert.equal(importParameterFile(model, { name: 'test', text, declared, reserved: ['test'] }).id, 'test-2')
  assert.match(generateBicep(imported.model).parameterFiles[1].content, /param vnetName = 'vnet-test'/)
})

test('single values can be set in any file and files can be renamed', () => {
  let model = addParameterSet(design(), { name: 'prod' }).model
  model = setParameterValue(model, 'prod', 'storage.networkAcls.bypass', 'None')
  model = setParameterValue(model, 'default', 'vnet.addressPrefixes', ['10.7.0.0/16'])
  model = setParameterValue(model, 'default', 'link:pe-storage.subnetName', 'snet-new')
  assert.equal(model.parameterSets?.[1].values['storage.networkAcls.bypass'], 'None')
  assert.deepEqual(model.resources[0].params.addressPrefixes, { mode: 'value', value: ['10.7.0.0/16'] })
  assert.equal(model.links[0].rule === 'private-endpoint' && model.links[0].settings.subnet.name, 'snet-new')
  const renamed = renameParameterSet(model, 'prod', { name: 'Production', environment: 'prod', reserved: ['production'] })
  assert.equal(renamed.id, 'production-2')
  assert.equal(renamed.model.parameterSets?.[1].values['storage.networkAcls.bypass'], 'None')
  assert.equal(renameParameterSet(model, 'prod', { name: 'prod' }).id, 'prod')
})
