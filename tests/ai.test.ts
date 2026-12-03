import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AiStore } from '../src/lib/ai/store'
import { createClaudeHandlers } from '../src/lib/ai/api'
import { createCopilotHandlers } from '../src/lib/ai/copilot-api'
import { listClaudeModels } from '../src/lib/ai/claude'
import { getVault } from '../src/lib/ai/vault'
import { GitHubStore } from '../src/lib/github/store'
import { GitHubClient } from '../src/lib/github/client'

const origin = 'http://localhost:3000'
const request = (method: string, data?: object, source = origin) => new Request(`${origin}/api/ai`, {
  method,
  headers: { origin: source, 'content-type': 'application/json' },
  body: data ? JSON.stringify(data) : undefined,
})
const models = [{ id: 'model-a', name: 'Model A' }]

test('Claude connection keeps secrets in vault and isolates users and writes', async () => {
  const store = new AiStore(':memory:')
  const secrets = new Map<string, string>()
  let user: { id: string } | null = null
  let failDelete = false
  const vault = {
    async set(name: string, value: string) { secrets.set(name, value) },
    async get(name: string) {
      const value = secrets.get(name)
      if (!value) throw new Error('Missing secret')
      return value
    },
    async delete(name: string) {
      if (failDelete) throw new Error('Vault unavailable')
      secrets.delete(name)
    },
  }
  const handlers = createClaudeHandlers({
    identity: async () => user,
    origin: () => origin,
    store: () => store,
    vault: () => vault,
    models: async key => {
      if (key !== 'test-key') throw new Error('Invalid test key')
      return models
    },
  })
  try {
    assert.equal((await handlers.GET()).status, 401)
    user = { id: 'alice' }
    assert.equal((await handlers.POST(request('POST', { key: 'test-key' }, 'https://other.example'))).status, 403)
    assert.equal((await handlers.POST(request('POST', { key: 'wrong-key' }))).status, 502)
    assert.equal(secrets.size, 0)
    const connected = await handlers.POST(request('POST', { key: 'test-key' }))
    assert.equal(connected.status, 200)
    assert.doesNotMatch(JSON.stringify(await connected.json()), /test-key/)
    assert.equal(secrets.size, 1)
    assert.equal((await handlers.PUT(request('PUT', { action: 'select', model: 'unknown' }))).status, 400)
    assert.equal((await handlers.PUT(request('PUT', { action: 'select', model: 'model-a' }))).status, 200)
    assert.equal(store.get('alice')?.defaultModel, 'model-a')
    user = { id: 'bob' }
    assert.equal((await (await handlers.GET()).json()).connected, false)
    assert.equal((await handlers.DELETE(request('DELETE'))).status, 409)
    user = { id: 'alice' }
    failDelete = true
    assert.equal((await handlers.DELETE(request('DELETE'))).status, 502)
    assert.ok(store.get('alice'))
    failDelete = false
    assert.equal((await handlers.DELETE(request('DELETE'))).status, 200)
    assert.equal(secrets.size, 0)
    assert.equal(store.get('alice'), null)
  } finally { store.close() }
})

test('vault configuration rejects arbitrary and insecure URLs', () => {
  const previous = process.env.AZURE_KEY_VAULT_URL
  try {
    for (const url of ['http://myvault.vault.azure.net', 'https://myvault.vault.azure.net.attacker.example', 'https://user@myvault.vault.azure.net', 'https://myvault.vault.azure.net/path']) {
      process.env.AZURE_KEY_VAULT_URL = url
      assert.equal(getVault(), null)
    }
    process.env.AZURE_KEY_VAULT_URL = 'https://myvault.vault.azure.net/'
    assert.ok(getVault())
  } finally {
    if (previous === undefined) delete process.env.AZURE_KEY_VAULT_URL
    else process.env.AZURE_KEY_VAULT_URL = previous
  }
})

test('Claude model discovery follows pagination and sends no project data', async () => {
  const paths: string[] = []
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(input.toString())
    paths.push(url.searchParams.get('after_id') || '')
    assert.equal(url.origin, 'https://api.anthropic.com')
    assert.equal(init?.method, undefined)
    assert.equal(init?.body, undefined)
    assert.equal(new Headers(init?.headers).get('x-api-key'), 'test-key')
    return Response.json(paths.length === 1
      ? { data: [{ id: 'a', display_name: 'A' }], has_more: true, last_id: 'a' }
      : { data: [{ id: 'b', display_name: 'B' }], has_more: false, last_id: 'b' })
  }
  assert.deepEqual(await listClaudeModels('test-key', fakeFetch), [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }])
  assert.deepEqual(paths, ['', 'a'])
})

test('Copilot requires explicit opt-in and a matching authorized GitHub account', async () => {
  const store = new AiStore(':memory:')
  const github = new GitHubStore(':memory:')
  let user: { id: string } | null = { id: 'alice' }
  let observedToken = ''
  const secret = 'a'.repeat(32)
  const config = { slug: 'test', clientId: 'id', clientSecret: 'secret', encryptionSecret: secret, origin, callbackUrl: `${origin}/api/github/callback` }
  const client = new GitHubClient('unused', async () => Response.json({ id: 1, login: 'alice' }))
  const handlers = createCopilotHandlers({
    identity: async () => user,
    origin: () => origin,
    config: () => config,
    githubStore: () => github,
    githubClient: () => client,
    store: () => store,
    models: async token => { observedToken = token; return models },
  })
  try {
    assert.equal((await handlers.POST(request('POST', { action: 'connect' }))).status, 409)
    await github.saveConnection('alice', { id: 1, login: 'alice' }, 'github-test-token', 3600, secret)
    assert.equal((await handlers.POST(request('POST', { action: 'connect' }, 'https://other.example'))).status, 403)
    assert.equal((await (await handlers.GET()).json()).connected, false)
    assert.equal((await handlers.POST(request('POST', { action: 'connect' }))).status, 200)
    assert.equal(observedToken, 'github-test-token')
    assert.equal((await handlers.POST(request('POST', { action: 'select', model: 'unknown' }))).status, 400)
    assert.equal((await handlers.POST(request('POST', { action: 'select', model: 'model-a' }))).status, 200)
    user = { id: 'bob' }
    assert.equal((await (await handlers.GET()).json()).connected, false)
    assert.equal((await handlers.POST(request('POST', { action: 'test' }))).status, 409)
    user = { id: 'alice' }
    github.disconnect('alice')
    assert.equal((await (await handlers.GET()).json()).needsReconnect, true)
    assert.equal((await handlers.DELETE(request('DELETE'))).status, 200)
    assert.equal(store.getCopilot('alice'), null)
  } finally {
    store.close()
    github.close()
  }
})
