import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createAssistantHandlers } from '../src/lib/ai/assistant/api'
import { applyProposal, canvasForPrompt, type ProposalCatalog } from '../src/lib/ai/assistant/proposal'
import { runClaudeAssistant, type AssistantRun } from '../src/lib/ai/assistant/providers'
import { catalogTools } from '../src/lib/ai/assistant/tools'
import { AiStore } from '../src/lib/ai/store'
import type { AvmCatalog } from '../src/lib/avm/catalog'
import type { CatalogEntry, ModuleSchema } from '../src/lib/avm/schema'
import type { CanvasModel } from '../src/lib/canvas/model'
import type { GitHubStore } from '../src/lib/github/store'

const parameter = (name: string, extra: Partial<ModuleSchema['parameters'][number]> = {}) => ({ name, type: 'string' as const, secure: false, requirement: 'optional' as const, description: '', hasDefault: false, ...extra })
const schemas: Record<string, Omit<ModuleSchema, 'version'>> = {
  'avm/res/network/virtual-network': { module: 'avm/res/network/virtual-network', title: 'VNet', description: '', outputs: [], roles: [], parameters: [parameter('name', { requirement: 'required' }), parameter('addressPrefixes', { type: 'array' }), parameter('subnets', { type: 'array' })] },
  'avm/res/key-vault/vault': { module: 'avm/res/key-vault/vault', title: 'Key Vault', description: '', outputs: [], roles: ['Key Vault Secrets User', 'Key Vault Reader'], parameters: [parameter('name', { requirement: 'required' }), parameter('privateEndpoints', { type: 'array' }), parameter('roleAssignments', { type: 'array' }), parameter('publicNetworkAccess'), parameter('adminSecret', { secure: true })] },
  'avm/res/web/site': { module: 'avm/res/web/site', title: 'Web App', description: '', outputs: [{ name: 'systemAssignedMIPrincipalId', type: 'string', nullable: true }], roles: [], parameters: [parameter('name', { requirement: 'required' }), parameter('kind', { requirement: 'required' }), parameter('serverFarmResourceId'), parameter('managedIdentities', { type: 'object' }), parameter('virtualNetworkSubnetResourceId')] },
  'avm/res/network/private-dns-zone': { module: 'avm/res/network/private-dns-zone', title: 'DNS', description: '', outputs: [], roles: [], parameters: [parameter('name')] },
}
const catalog: ProposalCatalog = {
  exists: async module => module in schemas,
  versions: async module => { if (!(module in schemas)) throw new Error('missing'); return ['2.0.0', '1.0.0'] },
  schema: async (module, version) => ({ ...schemas[module], version }),
}
const entries: CatalogEntry[] = Object.keys(schemas).map(module => ({ module, kind: 'resource', title: schemas[module].title, description: '', status: 'Available', ...(module.endsWith('vault') ? { aliases: 'KV' } : {}) }))
const avm = { catalog: async () => entries, versions: catalog.versions, schema: catalog.schema } as unknown as AvmCatalog
const empty = (): CanvasModel => ({ schemaVersion: 1, resources: [], links: [], customCode: '' })

test('assistant proposals are checked against the catalog, parameters and link rules before reaching the canvas', async () => {
  const { model, results } = await applyProposal(empty(), [
    { op: 'add_resource', id: 'vnet', module: 'avm/res/network/virtual-network', params: { name: { value: 'vnet-demo' }, addressPrefixes: { value: ['10.0.0.0/16'] } } },
    { op: 'add_resource', id: 'vault', module: 'avm/res/key-vault/vault', version: '9.9.9', params: { name: { value: 'kv' } } },
    { op: 'add_resource', id: 'app', module: 'avm/res/web/site', version: '1.0.0', params: { name: { value: 'app' }, kind: { value: 'app' }, serverFarmResourceId: { expression: 'plan.outputs.resourceId' } } },
    { op: 'add_resource', id: 'fake', module: 'avm/res/made/up' },
    { op: 'add_resource', id: 'vault', module: 'avm/res/key-vault/vault' },
    { op: 'add_resource', id: 'bad', module: 'avm/res/key-vault/vault', params: { notAParam: { value: 1 } } },
    { op: 'add_resource', id: 'secret', module: 'avm/res/key-vault/vault', params: { adminSecret: { value: 'p@ss' } } },
    { op: 'add_resource', id: 'owned', module: 'avm/res/key-vault/vault', params: { privateEndpoints: { value: [] } } },
    { op: 'add_resource', id: 'loader', module: 'avm/res/key-vault/vault', params: { name: { expression: "loadTextContent('x')" } } },
    { op: 'add_link', source: 'vault', target: 'vnet', subnetName: 'snet-pe', subnetAddressPrefix: '10.0.5.0/24' },
    { op: 'add_link', source: 'app', target: 'vnet', rule: 'vnet-integration' },
    { op: 'add_link', source: 'app', target: 'vault', role: 'Key Vault Secrets User' },
    { op: 'add_link', source: 'app', target: 'vault', role: 'Owner', rule: 'role-assignment' },
    { op: 'add_link', source: 'vnet', target: 'vault', rule: 'vnet-integration' },
    { op: 'add_link', source: 'vault', target: 'vnet', rule: 'private-endpoint', service: 'nope' },
    { op: 'update_resource', id: 'vault', params: { publicNetworkAccess: { value: 'Enabled' } } },
    { op: 'update_resource', id: 'app', unset: ['serverFarmResourceId'] },
    { op: 'delete_everything' },
  ], catalog)
  assert.deepEqual(results.filter(result => result.applied).map(result => result.description), [
    'Add vnet (avm/res/network/virtual-network)',
    'Add vault (avm/res/key-vault/vault) using 2.0.0 because 9.9.9 is not published',
    'Add app (avm/res/web/site)',
    'Private endpoint: vault to vnet',
    'VNet integration: app to vnet',
    'Managed identity access: app to vault',
    'Update app',
  ])
  const reasons = results.filter(result => !result.applied).map(result => result.reason ?? '')
  assert.match(reasons[0], /not in the Azure Verified Modules catalog/)
  assert.match(reasons[1], /already exists/)
  assert.match(reasons[2], /notAParam is not a parameter/)
  assert.match(reasons[3], /secure/)
  assert.match(reasons[4], /set by links/)
  assert.match(reasons[5], /load function/)
  assert.equal(reasons[6], 'This link already exists.')
  assert.match(reasons[7], /do not support/)
  assert.equal(reasons[8], 'This link already exists.')
  assert.match(reasons[9], /set by links/)
  assert.match(reasons[10], /unsupported format/)
  assert.deepEqual(model.resources.map(resource => [resource.id, resource.version]), [['vnet', '2.0.0'], ['vault', '2.0.0'], ['app', '1.0.0']])
  assert.equal(model.resources[2].params.serverFarmResourceId, undefined)
  assert.equal(model.dnsZoneModuleVersion, '2.0.0')
  const endpoint = model.links.find(link => link.rule === 'private-endpoint')
  assert.deepEqual(endpoint?.settings, { subnet: { name: 'snet-pe', addressPrefix: '10.0.5.0/24' }, service: 'vault', dns: { mode: 'create', zone: 'privatelink.vaultcore.azure.net' }, disablePublicAccess: true })
  assert.equal(model.links.find(link => link.rule === 'role-assignment')?.settings.role, 'Key Vault Secrets User')

  const removed = await applyProposal(model, [{ op: 'remove_resource', id: 'vnet' }, { op: 'remove_link', source: 'vault', target: 'app' }], catalog)
  assert.deepEqual(removed.model.links, [])
  assert.deepEqual(removed.model.resources.map(resource => resource.id), ['vault', 'app'])
  assert.equal(model.resources.length, 3)

  const fresh = { ...model, links: [] }
  const invalid = await applyProposal(fresh, [
    { op: 'add_link', source: 'app', target: 'vault', role: 'Owner' },
    { op: 'add_link', source: 'vault', target: 'vnet', service: 'nope' },
    { op: 'add_link', source: 'vault', target: 'vnet', subnetAddressPrefix: '10.0.999.0/24' },
  ], catalog)
  assert.deepEqual(invalid.results.map(result => result.reason), [
    'Owner is not a role this module accepts by name.',
    'nope is not a private link service for this resource.',
    'The subnet name or address range is not valid.',
  ])
  assert.deepEqual(invalid.model.links, [])
})

test('Claude assistant runs catalog tools and returns the proposal from the final tool call', async () => {
  const bodies: Array<{ model: string; messages: Array<{ role: string; content: unknown }>; tools: Array<{ name: string }> }> = []
  const replies = [
    { content: [{ type: 'text', text: 'Looking up modules.' }, { type: 'tool_use', id: 't1', name: 'search_modules', input: { query: 'kv' } }], stop_reason: 'tool_use' },
    { content: [{ type: 'tool_use', id: 't2', name: 'get_module', input: { module: 'avm/res/key-vault/vault' } }, { type: 'tool_use', id: 't3', name: 'missing_tool', input: {} }], stop_reason: 'tool_use' },
    { content: [{ type: 'tool_use', id: 't4', name: 'propose_changes', input: { summary: 'Added a vault.', operations: [{ op: 'add_resource', id: 'vault', module: 'avm/res/key-vault/vault' }] } }], stop_reason: 'tool_use' },
  ]
  const request: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://api.anthropic.com/v1/messages')
    assert.equal((init?.headers as Record<string, string>)['x-api-key'], 'sk-test')
    bodies.push(JSON.parse(String(init?.body)))
    return Response.json(replies[bodies.length - 1])
  }
  const run: AssistantRun = { system: 'system', prompt: 'add a key vault', model: 'claude-test', tools: catalogTools(avm) }
  assert.deepEqual(await runClaudeAssistant('sk-test', run, request), { summary: 'Added a vault.', operations: [{ op: 'add_resource', id: 'vault', module: 'avm/res/key-vault/vault' }] })
  assert.equal(bodies.length, 3)
  assert.equal(bodies[0].model, 'claude-test')
  assert.deepEqual(bodies[0].tools.map(tool => tool.name), ['search_modules', 'get_module', 'propose_changes'])
  const firstResults = bodies[1].messages[2].content as Array<{ tool_use_id: string; content: string }>
  assert.equal(firstResults[0].tool_use_id, 't1')
  assert.deepEqual(JSON.parse(firstResults[0].content).results.map((item: { module: string }) => item.module), ['avm/res/key-vault/vault'])
  const secondResults = bodies[2].messages[4].content as Array<{ content: string; is_error?: boolean }>
  const vault = JSON.parse(secondResults[0].content)
  assert.equal(vault.latestVersion, '2.0.0')
  assert.deepEqual(vault.supports, { privateEndpointLink: true, vnetIntegrationLink: false, managedIdentity: false, roleAssignments: true })
  assert.equal(secondResults[1].is_error, true)

  const answer = await runClaudeAssistant('sk-test', run, async () => Response.json({ content: [{ type: 'text', text: 'You still need a name.' }], stop_reason: 'end_turn' }))
  assert.deepEqual(answer, { summary: 'You still need a name.', operations: [] })
  await assert.rejects(runClaudeAssistant('sk-test', run, async () => new Response('{}', { status: 401 })), /rejected the saved API key/)
  await assert.rejects(runClaudeAssistant('sk-test', run, async () => new Response('{}', { status: 429 })), /rate limiting/)
  await assert.rejects(runClaudeAssistant('sk-test', run, async () => Response.json({ content: [{ type: 'tool_use', id: 'x', name: 'search_modules', input: { query: 'x' } }], stop_reason: 'tool_use' })), /too many steps/)
})

test('assistant API requires project ownership and consent, and shares custom Bicep only when allowed', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-assistant-test-'))
  const store = new AiStore(join(directory, 'ai.sqlite'))
  const projectId = '11111111-1111-4111-8111-111111111111'
  let user: { id: string } | null = null
  const prompts: string[] = []
  let reply: unknown = { summary: 'Added a vault.', operations: [{ op: 'add_resource', id: 'vault', module: 'avm/res/key-vault/vault', params: { name: { value: 'kv' } } }] }
  const handlers = createAssistantHandlers({
    identity: async () => user,
    origin: () => 'http://localhost:3000',
    ownsProject: (userId, id) => userId === 'alice' && id === projectId,
    store: () => store,
    vault: () => ({ get: async () => 'sk-secret', set: async () => undefined, delete: async () => undefined }),
    githubConfig: () => null,
    githubStore: () => ({}) as GitHubStore,
    githubClient: () => { throw new Error('unused') },
    catalog: () => avm,
    runClaude: async (key, run) => { assert.equal(key, 'sk-secret'); assert.equal(run.model, 'claude-test'); prompts.push(run.prompt); return reply },
    runCopilot: async () => { throw new Error('unused') },
  })
  const canvas: CanvasModel = { ...empty(), customCode: "param token string = 'super-secret-custom-code'" }
  const post = (body: object, origin = 'http://localhost:3000') => handlers.POST(new Request('http://localhost:3000/api/ai/assistant', { method: 'POST', headers: { origin }, body: JSON.stringify({ projectId, ...body }) }))
  const get = (id = projectId) => handlers.GET(new Request(`http://localhost:3000/api/ai/assistant?projectId=${id}`))
  try {
    assert.equal((await get()).status, 401)
    assert.equal((await post({ action: 'ask', provider: 'claude', prompt: 'hi', canvas })).status, 401)
    user = { id: 'bob' }
    assert.equal((await get()).status, 404)
    assert.equal((await post({ action: 'consent', provider: 'claude', includeCustomCode: false })).status, 404)
    user = { id: 'alice' }
    assert.equal((await post({ action: 'consent', provider: 'claude', includeCustomCode: false }, 'https://evil.example')).status, 403)
    let status = await (await get()).json()
    assert.equal(status.providers.claude.available, false)
    assert.match(status.providers.claude.reason, /Connect Claude/)
    store.create('alice', 'secret-name')
    assert.match((await (await get()).json()).providers.claude.reason, /default Claude model/)
    store.setDefault('alice', 'secret-name', 'claude-test')
    status = await (await get()).json()
    assert.deepEqual(status.providers.claude, { available: true, model: 'claude-test', reason: null })
    assert.deepEqual(status.consents, [])

    const blocked = await post({ action: 'ask', provider: 'claude', prompt: 'add a key vault', canvas })
    assert.equal(blocked.status, 409)
    assert.equal(prompts.length, 0)
    assert.equal((await post({ action: 'ask', provider: 'claude', prompt: 'x', canvas: { ...canvas, schemaVersion: 2 } })).status, 400)

    assert.equal((await post({ action: 'consent', provider: 'claude', includeCustomCode: false })).status, 200)
    const asked = await post({ action: 'ask', provider: 'claude', prompt: 'add a key vault', canvas })
    assert.equal(asked.status, 200)
    const result = await asked.json()
    assert.equal(result.summary, 'Added a vault.')
    assert.deepEqual(result.canvas.resources.map((resource: { id: string }) => resource.id), ['vault'])
    assert.equal(result.canvas.customCode, canvas.customCode)
    assert.equal(JSON.stringify(result).includes('sk-secret'), false)
    assert.match(prompts[0], /add a key vault/)
    assert.doesNotMatch(prompts[0], /super-secret-custom-code/)
    assert.match(prompts[0], /\(not shared\)/)

    await post({ action: 'consent', provider: 'claude', includeCustomCode: true })
    await post({ action: 'ask', provider: 'claude', prompt: 'review', canvas })
    assert.match(prompts[1], /super-secret-custom-code/)
    assert.deepEqual(canvasForPrompt(canvas, false).customBicep, '(not shared)')

    reply = { summary: 'x', operations: 'not a list' }
    assert.equal((await post({ action: 'ask', provider: 'claude', prompt: 'x', canvas })).status, 502)
    assert.equal((await post({ action: 'ask', provider: 'copilot', prompt: 'x', canvas })).status, 409)
    await post({ action: 'revoke', provider: 'claude' })
    assert.equal((await post({ action: 'ask', provider: 'claude', prompt: 'x', canvas })).status, 409)
    assert.equal(prompts.length, 3)
  } finally {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
