import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { createAvmHandler } from '../src/lib/avm/api'
import { createAvmCatalog } from '../src/lib/avm/catalog'
import { catalogFromCsv, parseModuleSchema } from '../src/lib/avm/schema'
import { parseDiagnostics, unsafeForServerBuild, validateBicep } from '../src/lib/bicep-validate'
import { generateBicep } from '../src/lib/canvas/generate'
import { createValidateHandler } from '../src/lib/canvas/validate-api'

const template = {
  metadata: { name: 'Example', description: 'Deploys an example.' },
  definitions: { subnetType: { type: 'object', properties: {} } },
  parameters: {
    name: { type: 'string', metadata: { description: 'Required. Name.' } },
    prefixes: { type: 'array', nullable: true, metadata: { description: 'Conditional. Needed when no pool is used.' } },
    location: { type: 'string', defaultValue: '[resourceGroup().location]', metadata: { description: 'Optional. Location.' } },
    sku: { type: 'string', defaultValue: 'Standard', allowedValues: ['Standard', 'Premium'] },
    subnet: { $ref: '#/definitions/subnetType', nullable: true },
    password: { type: 'securestring' },
  },
  outputs: { resourceId: { type: 'string' }, principalId: { type: 'string', nullable: true } },
  variables: { builtInRoleNames: { Reader: 'id', Contributor: 'id' } },
}

test('module schemas classify AVM required, conditional, optional, secure and referenced parameters', () => {
  const schema = parseModuleSchema('avm/res/example/thing', '1.2.3', template)
  const byName = Object.fromEntries(schema.parameters.map(parameter => [parameter.name, parameter]))
  assert.deepEqual(schema.parameters.map(parameter => parameter.name), ['name', 'password', 'prefixes', 'location', 'sku', 'subnet'])
  assert.equal(byName.name.requirement, 'required')
  assert.equal(byName.name.description, 'Name.')
  assert.equal(byName.prefixes.requirement, 'conditional')
  assert.equal(byName.password.secure, true)
  assert.equal(byName.password.requirement, 'required')
  assert.deepEqual(byName.sku.allowedValues, ['Standard', 'Premium'])
  assert.equal(byName.location.hasDefault, true)
  assert.equal(byName.subnet.type, 'object')
  assert.deepEqual(schema.outputs, [{ name: 'resourceId', type: 'string', nullable: false }, { name: 'principalId', type: 'string', nullable: true }])
  assert.deepEqual(schema.roles, ['Contributor', 'Reader'])
})

test('catalog indexes keep top-level modules and handle quoted CSV fields', () => {
  const csv = 'ProviderNamespace,ResourceType,ModuleDisplayName,AlternativeNames,ModuleName,ParentModule,ModuleStatus,Description\n' +
    'Microsoft.Web,sites,"Web, Function Apps","App Service, Function App",avm/res/web/site,n/a,Available,"Deploys ""sites"""\n' +
    'Microsoft.Web,sites/slots,Slot,,avm/res/web/site/slot,avm/res/web/site,Available,Child\n' +
    'Microsoft.Old,things,Old,n/a,avm/res/old/thing,,Deprecated,Old\n' +
    'Bad,bad,Bad,,../../etc,,Available,Bad\n'
  assert.deepEqual(catalogFromCsv('resource', csv), [{ module: 'avm/res/web/site', kind: 'resource', title: 'Web, Function Apps', description: 'Deploys "sites"', status: 'Available', aliases: 'App Service, Function App', resourceType: 'Microsoft.Web/sites' }])
})

test('catalog service verifies registry digests, rejects unsafe paths and reuses cached data', async () => {
  const blob = Buffer.from(JSON.stringify(template))
  const digest = `sha256:${createHash('sha256').update(blob).digest('hex')}`
  let tampered = false
  let offline = false
  let now = 0
  const requests: string[] = []
  const request: typeof fetch = async input => {
    const url = String(input)
    requests.push(url)
    if (offline) throw new Error('offline')
    if (url.endsWith('BicepResourceModules.csv')) return new Response('ModuleDisplayName,ModuleName,ParentModule,ModuleStatus\nThing,avm/res/example/thing,n/a,Available\n')
    if (url.endsWith('BicepPatternModules.csv')) return new Response('ModuleDisplayName,ModuleName,ModuleStatus\nPattern,avm/ptn/example/pattern,Available\n')
    if (url.endsWith('/tags/list')) return Response.json({ tags: ['1.2.3', '1.10.0', 'latest', '1.9.9'] })
    if (url.includes('/manifests/')) return Response.json({ layers: [{ mediaType: 'application/vnd.ms.bicep.module.layer.v1+json', digest }] })
    if (url.includes('/blobs/')) return new Response(tampered ? Buffer.from('{}') : blob)
    return new Response('{}', { status: 404 })
  }
  const catalog = createAvmCatalog(request, () => now)
  assert.deepEqual((await catalog.catalog()).map(entry => entry.module), ['avm/ptn/example/pattern', 'avm/res/example/thing'])
  assert.deepEqual(await catalog.versions('avm/res/example/thing'), ['1.10.0', '1.9.9', '1.2.3'])
  await assert.rejects(catalog.versions('https://evil.example/x'), /Invalid module/)
  await assert.rejects(catalog.schema('avm/res/example/thing', '1.2.3; rm'), /Invalid module/)
  assert.ok(requests.every(url => url.startsWith('https://mcr.microsoft.com/v2/bicep/avm/') || url.startsWith('https://raw.githubusercontent.com/Azure/Azure-Verified-Modules/')))
  tampered = true
  await assert.rejects(catalog.schema('avm/res/example/thing', '1.2.3'), /did not match its registry digest/)
  tampered = false
  assert.equal((await catalog.schema('avm/res/example/thing', '1.2.3')).title, 'Example')
  offline = true
  now = 10 * 60 * 60 * 1000
  assert.equal((await catalog.catalog()).length, 2)
  assert.equal((await catalog.schema('avm/res/example/thing', '1.2.3')).title, 'Example')

  let user: { id: string } | null = null
  const handler = createAvmHandler({ identity: async () => user, catalog: () => catalog })
  assert.equal((await handler(new Request('http://localhost/api/avm?view=catalog'))).status, 401)
  user = { id: 'alice' }
  assert.equal((await handler(new Request('http://localhost/api/avm?view=schema&module=bad&version=1.0.0'))).status, 400)
  assert.equal((await handler(new Request('http://localhost/api/avm?view=catalog'))).status, 200)
})

test('server Bicep validation refuses local file access and maps diagnostics to canvas items', async () => {
  assert.match(unsafeForServerBuild("var x = loadTextContent('../../.env.local')") ?? '', /load function/)
  assert.match(unsafeForServerBuild("import * as types from 'types.bicep'") ?? '', /import/)
  assert.match(unsafeForServerBuild("module x './local.bicep' = {}") ?? '', /not a public Azure Verified Module/)
  assert.match(unsafeForServerBuild("module x 'br:myregistry.azurecr.io/x:1.0.0' = {}") ?? '', /not a public/)
  assert.equal(unsafeForServerBuild("module x 'br/public:avm/res/web/site:0.24.1' = {}"), null)
  const skipped = await validateBicep({ content: "var x = loadTextContent('/etc/passwd')\n", ranges: [], issues: [], parameterFiles: [], parameters: [] }, '/nonexistent/bicep')
  assert.equal(skipped.status, 'skipped')
  const missing = await validateBicep({ content: "param x string\n", ranges: [], issues: [], parameterFiles: [], parameters: [] }, '/nonexistent/bicep')
  assert.equal(missing.status, 'unavailable')
  assert.deepEqual(parseDiagnostics('/tmp/a/main.bicep(7,5) : Error BCP037: The property "x" is not allowed. [https://aka.ms/bicep]\nnoise', { ranges: [{ target: 'storage', start: 5, end: 9 }] }),
    [{ level: 'error', code: 'BCP037', message: 'The property "x" is not allowed.', line: 7, target: 'storage' }])

  let user: { id: string } | null = { id: 'alice' }
  const seen: string[] = []
  const handler = createValidateHandler({ identity: async () => user, origin: () => 'http://localhost:3000', validate: async generated => { seen.push(generated.content); return { status: 'passed', diagnostics: [] } } })
  const post = (body: unknown, origin = 'http://localhost:3000') => handler(new Request('http://localhost:3000/api/iac/validate', { method: 'POST', headers: { origin }, body: JSON.stringify(body) }))
  const canvas = { schemaVersion: 1, resources: [], links: [], customCode: 'param x string' }
  assert.equal((await post({ canvas }, 'https://evil.example')).status, 403)
  assert.equal((await post({ canvas: { ...canvas, schemaVersion: 2 } })).status, 400)
  assert.deepEqual(await (await post({ canvas })).json(), { status: 'passed', diagnostics: [] })
  assert.equal(seen[0], generateBicep(canvas as never).content)
  const broken = await (await post({ canvas: { ...canvas, links: [{ id: 'x', rule: 'vnet-integration', source: 'a', target: 'b', settings: { subnet: { name: 's' } } }] } })).json()
  assert.equal(broken.status, 'failed')
  assert.equal(seen.length, 1)
  user = null
  assert.equal((await post({ canvas })).status, 401)
})
