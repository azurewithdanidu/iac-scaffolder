import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { ClaudeError } from '../src/lib/ai/claude'
import type { AssistantRun } from '../src/lib/ai/assistant/providers'
import { AiStore } from '../src/lib/ai/store'
import { GitHubClient } from '../src/lib/github/client'
import { createLandingZoneAssistant } from '../src/lib/landing-zone/assistant'

const origin = 'http://localhost:3000'
const projectId = '11111111-1111-4111-8111-111111111111'
const sha1 = (text: string) => createHash('sha1').update(text).digest('hex')

const template = `@description('Hub network name')
param hubName string
param addressSpace array
param deployBastion bool
param adminSecret string
@secure()
param sqlPassword string
`
const parameterFile = `using '../main.bicep'

param hubName = 'vnet-hub'
param addressSpace = [
  '10.0.0.0/16'
]
param deployBastion = true
param adminSecret = readEnvironmentVariable('ADMIN_SECRET')
param sqlPassword = 'literal-password-do-not-share'
`
const files = new Map([
  ['platform/main.bicep', template],
  ['platform/parameters/prod.bicepparam', parameterFile],
  ['platform/parameters/test.bicepparam', parameterFile.replace("'vnet-hub'", "'vnet-hub-test'")],
])

const fetchGitHub: typeof fetch = async input => {
  const url = new URL(String(input))
  if (url.pathname === '/repos/example/lz') return Response.json({ default_branch: 'main' })
  if (url.pathname === '/repos/example/lz/commits/main') return Response.json({ sha: 'a'.repeat(40), commit: { tree: { sha: 'b'.repeat(40) } } })
  if (url.pathname === `/repos/example/lz/git/trees/${'b'.repeat(40)}`) {
    return Response.json({ truncated: false, tree: Array.from(files, ([path, content]) => ({ path, type: 'blob', mode: '100644', sha: sha1(content), size: Buffer.byteLength(content) })) })
  }
  for (const content of Array.from(files.values())) {
    if (url.pathname.endsWith(`/git/blobs/${sha1(content)}`)) return Response.json({ sha: sha1(content), size: Buffer.byteLength(content), encoding: 'base64', content: Buffer.from(content).toString('base64') })
  }
  throw new Error(`Unexpected GitHub request: ${url.pathname}`)
}

function setup() {
  const store = new AiStore(':memory:')
  let user: { id: string } | null = null
  let denied = false
  const seen: { runs: AssistantRun[]; toolOutputs: string[] } = { runs: [], toolOutputs: [] }
  let reply: (run: AssistantRun) => Promise<unknown> = async () => ({ summary: 'ok', changes: [] })
  const ask = createLandingZoneAssistant({
    identity: async () => user,
    origin: () => origin,
    access: async (userId, id) => denied || id !== projectId || userId === 'mallory'
      ? { response: Response.json({ error: 'Landing zone not found.' }, { status: 404 }) }
      : { project: { id, name: 'Platform' }, client: new GitHubClient('token', fetchGitHub), repository: { id: 24, fullName: 'example/lz' } },
    store: () => store,
    credential: async (_userId, provider) => ({ secret: `${provider}-secret`, model: 'test-model' }),
    runClaude: async (key, run) => { assert.equal(key, 'claude-secret'); seen.runs.push(run); return reply(run) },
    runCopilot: async () => { throw new Error('unused') },
  })
  const post = (body: object, from = origin, id = projectId) => ask(new Request(`${origin}/api/landing-zones/${id}/assistant`, { method: 'POST', headers: { origin: from }, body: JSON.stringify(body) }), id)
  return { store, seen, post, signIn: (id: string | null) => { user = id ? { id } : null }, setReply: (next: typeof reply) => { reply = next } }
}

test('the assistant needs a sign-in, access to the landing zone and consent, and validates the request', async () => {
  const w = setup()
  const body = { provider: 'claude', prompt: 'Rename the hub' }
  assert.equal((await w.post(body)).status, 401)
  w.signIn('dave')
  assert.equal((await w.post(body, 'https://evil.example')).status, 403)
  assert.equal((await w.post({ ...body, extra: true })).status, 400)
  assert.equal((await w.post({ ...body, prompt: '   ' })).status, 400)
  assert.equal((await w.post({ ...body, provider: 'other' })).status, 400)
  w.signIn('mallory')
  assert.equal((await w.post(body)).status, 404)
  w.signIn('dave')
  assert.equal((await w.post(body)).status, 409)
  // Consent is per person, project and provider.
  w.store.grantConsent('someone-else', projectId, 'claude', false)
  assert.equal((await w.post(body)).status, 409)
  assert.equal(w.seen.runs.length, 0)
})

test('the assistant reads only plain values, and its proposed changes are checked like a save before they reach the page', async () => {
  const w = setup()
  w.signIn('dave')
  w.store.grantConsent('dave', projectId, 'claude', false)
  w.setReply(async run => {
    const call = async (name: string, input: unknown) => { const output = JSON.stringify(await run.tools.find(tool => tool.name === name)?.handler?.(input)); w.seen.toolOutputs.push(output); return output }
    await call('list_parameter_files', {})
    await call('get_parameter_file', { path: 'platform/parameters/prod.bicepparam' })
    assert.match(await call('get_parameter_file', { path: 'nope.bicepparam' }), /Use a path from list_parameter_files/)
    return {
      summary: 'Renamed the hub and opened the address space.',
      changes: [
        { path: 'platform/parameters/prod.bicepparam', name: 'hubName', value: 'vnet-hub-2' },
        { path: 'platform/parameters/test.bicepparam', name: 'addressSpace', value: ['10.5.0.0/16'] },
        { path: 'platform/parameters/prod.bicepparam', name: 'hubName', value: 'again' },
        { path: 'platform/parameters/prod.bicepparam', name: 'deployBastion', value: 'yes' },
        { path: 'platform/parameters/prod.bicepparam', name: 'deployBastion', value: true },
        { path: 'platform/parameters/prod.bicepparam', name: 'adminSecret', value: 'x' },
        { path: 'platform/parameters/prod.bicepparam', name: 'sqlPassword', value: 'new' },
        { path: 'platform/parameters/prod.bicepparam', name: 'location', value: 'westeurope' },
        { path: 'platform/main.bicep', name: 'hubName', value: 'x' },
        { path: 'platform/parameters/missing.bicepparam', name: 'hubName', value: 'x' },
        { nonsense: true },
      ],
    }
  })
  const response = await w.post({
    provider: 'claude', prompt: 'Rename the hub to vnet-hub-2', selectedPath: 'platform/parameters/prod.bicepparam',
    staged: { 'platform/parameters/prod.bicepparam': { deployBastion: false } },
    history: [{ role: 'user', text: 'earlier question' }, { role: 'assistant', text: 'earlier answer' }],
  })
  assert.equal(response.status, 200)
  const answer = await response.json()
  assert.equal(answer.model, 'test-model')
  assert.equal(answer.summary, 'Renamed the hub and opened the address space.')
  assert.deepEqual(answer.results.map((item: { path: string; name: string; applied: boolean; reason?: string }) => [item.name, item.applied, item.reason ?? '']), [
    ['hubName', true, ''],
    ['addressSpace', true, ''],
    ['hubName', false, 'The same value was listed twice.'],
    ['deployBastion', false, 'deployBastion must stay true or false.'],
    ['deployBastion', false, 'It already has this value.'],
    ['adminSecret', false, 'adminSecret uses an expression or function, so it cannot be edited here.'],
    ['sqlPassword', false, 'Secure values cannot be changed here.'],
    ['location', false, 'location is not set in this file. Only values that are already set can be changed.'],
    ['hubName', false, 'That parameter file does not exist.'],
    ['hubName', false, 'That parameter file does not exist.'],
    ['', false, 'The change was not readable.'],
  ])
  assert.deepEqual([answer.results[0].before, answer.results[0].after, answer.results[1].before], ['vnet-hub', 'vnet-hub-2', ['10.0.0.0/16']])

  // The model saw the plain values and descriptions, never an expression or a secure value, and was told what is already staged.
  const seen = w.seen.toolOutputs.join('\n')
  assert.match(seen, /vnet-hub/)
  assert.match(seen, /Hub network name/)
  assert.equal(seen.includes('ADMIN_SECRET'), false)
  assert.equal(seen.includes('literal-password-do-not-share'), false)
  assert.match(seen, /"name":"sqlPassword"[^}]*"locked":"secure value, not shown"/)
  assert.match(seen, /"name":"adminSecret"[^}]*"editable":false/)
  const [run] = w.seen.runs
  assert.deepEqual(run.tools.map(tool => tool.name), ['list_parameter_files', 'get_parameter_file', 'propose_changes'])
  assert.match(run.prompt, /File open on the page: platform\/parameters\/prod\.bicepparam/)
  assert.match(run.prompt, /"deployBastion":false/)
  assert.match(run.prompt, /- assistant: earlier answer/)
  assert.match(run.prompt, /Request:\nRename the hub to vnet-hub-2/)
  assert.equal(run.prompt.includes('literal-password-do-not-share'), false)
  assert.match(run.system, /cannot change Bicep templates/)
})

test('assistant provider failures are reported and a second request waits for the first', async () => {
  const w = setup()
  w.signIn('dave')
  w.store.grantConsent('dave', projectId, 'claude', false)
  w.setReply(async () => { throw new ClaudeError(429, 'Claude is rate limiting requests.') })
  const limited = await w.post({ provider: 'claude', prompt: 'hello' })
  assert.deepEqual([limited.status, (await limited.json()).error], [429, 'Claude is rate limiting requests.'])
  w.setReply(async () => ({ not: 'a proposal' }))
  assert.equal((await w.post({ provider: 'claude', prompt: 'hello' })).status, 502)

  let release: () => void = () => undefined
  w.setReply(() => new Promise(resolve => { release = () => resolve({ summary: 'done', changes: [] }) }))
  const first = w.post({ provider: 'claude', prompt: 'slow' })
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal((await w.post({ provider: 'claude', prompt: 'second' })).status, 429)
  release()
  assert.equal((await first).status, 200)
  // A question without changes is a normal answer.
  w.setReply(async () => ({ summary: 'Nothing to change.' }))
  const answer = await (await w.post({ provider: 'claude', prompt: 'what is set?' })).json()
  assert.deepEqual([answer.summary, answer.results], ['Nothing to change.', []])
})
