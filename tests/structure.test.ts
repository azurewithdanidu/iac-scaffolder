import assert from 'node:assert/strict'
import { test } from 'node:test'
import { layoutModules, moduleEdges, parseModules, resolveLocalModule } from '../src/lib/canvas/structure'

const source = `targetScope = 'subscription'
param location string = 'westeurope'

// The hub network
module hub 'br/public:avm/res/network/virtual-network:0.5.1' = {
  scope: resourceGroup('rg-hub')
  name: 'hub-\${uniqueString(location)}'
  params: {
    name: 'vnet-hub'
    // addresses stay in one place
    addressPrefixes: [
      '10.0.0.0/16'
    ]
    tags: {
      note: 'braces } and { inside text are fine'
    }
  }
}

module firewall './modules/firewall.bicep' = if (deployFirewall) {
  name: 'firewall'
  params: {
    subnetId: hub.outputs.subnetResourceIds[0]
    location: location
  }
  dependsOn: [
    hub
  ]
}

module spokes 'br/public:avm/res/network/virtual-network:0.5.1' = [for name in spokeNames: {
  name: 'spoke-\${name}'
  params: {
    name: name
    peerTo: hub.id
  }
}]

module registryModule 'br:contoso.azurecr.io/bicep/policy:1.2.0' = {
  name: 'policy'
  params: {}
}

resource notAModule 'Microsoft.Resources/resourceGroups@2022-09-01' = {
  name: 'rg'
}
`

test('modules are read with what they are given, how they are built and what they depend on', () => {
  const modules = parseModules(source)
  assert.deepEqual(modules.map(item => [item.symbol, item.kind, item.title, item.version ?? null]), [
    ['hub', 'avm', 'Virtual Network', '0.5.1'],
    ['firewall', 'local', 'Firewall', null],
    ['spokes', 'avm', 'Virtual Network', '0.5.1'],
    ['registryModule', 'registry', 'Policy', '1.2.0'],
  ])
  const [hub, firewall, spokes, registry] = modules
  assert.deepEqual(hub.params.map(item => item.name), ['name', 'addressPrefixes', 'tags'])
  assert.equal(hub.params[0].value, "'vnet-hub'")
  assert.equal(hub.params[1].value, "[ '10.0.0.0/16' ]")
  assert.equal(hub.params[2].value, "{ note: 'braces } and { inside text are fine' }")
  assert.equal(hub.scope, "resourceGroup('rg-hub')")
  assert.equal(hub.deploymentName, "'hub-${uniqueString(location)}'")
  assert.equal(hub.line, 5)
  assert.deepEqual([firewall.condition, firewall.loop, firewall.dependsOn, firewall.uses], ['(deployFirewall)', undefined, ['hub'], ['hub']])
  assert.deepEqual([spokes.condition, spokes.loop, spokes.uses], [undefined, 'name in spokeNames', ['hub']])
  assert.deepEqual([registry.params, registry.dependsOn, registry.uses], [[], [], []])
  assert.deepEqual(moduleEdges(modules), [{ from: 'hub', to: 'firewall', kind: 'uses' }, { from: 'hub', to: 'spokes', kind: 'uses' }])
  // Unfinished or odd input is skipped, never thrown on.
  assert.deepEqual(parseModules("module broken 'x.bicep' = {\n  name: 'a'\n"), [])
  assert.deepEqual(parseModules(''), [])
})

test('local modules resolve relative to the file that names them, and never leave the repository', () => {
  assert.equal(resolveLocalModule('platform/main.bicep', './modules/firewall.bicep'), 'platform/modules/firewall.bicep')
  assert.equal(resolveLocalModule('platform/modules/firewall.bicep', '../shared/tags.bicep'), 'platform/shared/tags.bicep')
  assert.equal(resolveLocalModule('main.bicep', 'modules/a.bicep'), 'modules/a.bicep')
  for (const reference of ['../../x.bicep', 'br/public:avm/res/x:1.0.0', 'ts:sub/rg/spec:1', '/etc/x.bicep', './modules', 'a\\b.bicep']) assert.equal(resolveLocalModule('platform/main.bicep', reference), null, reference)
})

test('modules are laid out in columns by what they build on, and an expanded module takes a taller slot', () => {
  const modules = parseModules(source)
  const options = { origin: { x: 100, y: 50 }, collapsedHeight: 90, expandedHeight: 400, columnWidth: 300, gap: 20 }
  const closed = layoutModules(modules, { ...options, expanded: new Set() })
  assert.deepEqual(closed.placed, [
    { symbol: 'hub', x: 100, y: 50 }, { symbol: 'firewall', x: 400, y: 50 }, { symbol: 'spokes', x: 400, y: 160 }, { symbol: 'registryModule', x: 100, y: 160 },
  ])
  const open = layoutModules(modules, { ...options, expanded: new Set(['firewall']) })
  assert.equal(open.placed.find(item => item.symbol === 'spokes')?.y, 470)
  assert.equal(open.placed.find(item => item.symbol === 'registryModule')?.y, 160)
  // Top to bottom: each layer is a row, as tall as its tallest module, with its modules side by side.
  const down = layoutModules(modules, { ...options, expanded: new Set(['hub']), direction: 'down' })
  assert.deepEqual(down.placed, [
    { symbol: 'hub', x: 100, y: 50 }, { symbol: 'firewall', x: 100, y: 470 }, { symbol: 'spokes', x: 400, y: 470 }, { symbol: 'registryModule', x: 400, y: 50 },
  ])
  assert.equal(down.height, 400 + 20 + 90)
  // A dependency cycle does not loop forever.
  const cycle = parseModules("module a './a.bicep' = {\n  name: 'a'\n  params: { x: b.outputs.y }\n}\nmodule b './b.bicep' = {\n  name: 'b'\n  params: { x: a.outputs.y }\n}\n")
  assert.equal(layoutModules(cycle, { ...options, expanded: new Set() }).placed.length, 2)
})
