import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AzureEnvironmentStore, createAzureEnvironmentHandlers, verifyEnvironment, type EnvironmentInput } from '../src/lib/azure/environment'

const input: EnvironmentInput = { tenantId: '11111111-1111-4111-8111-111111111111', subscriptionId: '22222222-2222-4222-8222-222222222222', resourceGroup: 'rg-test' }
const respond = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status })

test('verification distinguishes writable, read-only, missing and denied groups', async () => {
  const token = async () => 't'
  const permissions = (actions: string[]) => async (url: string | URL | Request) => String(url).includes('permissions') ? respond(200, { value: [{ actions, notActions: [] }] }) : respond(200)
  assert.equal(await verifyEnvironment(input, token, permissions(['*']) as typeof fetch), 'connected')
  assert.equal(await verifyEnvironment(input, token, permissions(['*/read']) as typeof fetch), 'read-only')
  assert.equal(await verifyEnvironment(input, token, (async () => respond(404)) as typeof fetch), 'not-found')
  assert.equal(await verifyEnvironment(input, token, (async () => respond(403)) as typeof fetch), 'no-access')
  assert.equal(await verifyEnvironment(input, async () => { throw new Error('x') }), 'no-access')
})

test('only admins can change the environment and everyone can read it', async () => {
  const store = new AzureEnvironmentStore(':memory:')
  let user = 'admin'
  const projectId = '33333333-3333-4333-8333-333333333333'
  const handlers = createAzureEnvironmentHandlers({
    configured: () => true, identity: async () => ({ id: user }), store: () => store, origin: () => 'http://x.test',
    role: id => id === 'admin' ? 'admin' : id === 'dev' ? 'developer' : null, verify: async () => 'connected',
  })
  const put = (body: unknown) => new Request('http://x.test', { method: 'PUT', headers: { origin: 'http://x.test' }, body: JSON.stringify(body) })
  assert.equal((await handlers.PUT(put({ ...input, resourceGroup: '' }), projectId)).status, 400)
  const saved = await handlers.PUT(put(input), projectId)
  assert.equal((await saved.json()).environment.status, 'connected')
  user = 'dev'
  assert.equal((await handlers.PUT(put(input), projectId)).status, 403)
  assert.equal((await (await handlers.GET(new Request('http://x.test'), projectId)).json()).environment.resourceGroup, 'rg-test')
  user = 'stranger'
  assert.equal((await handlers.GET(new Request('http://x.test'), projectId)).status, 404)
})

test('rate limiter blocks bursts and recovers after the window', async () => {
  const { allow } = await import('../src/lib/rate-limit')
  assert.equal(allow('k', 2, 1000, 0), true)
  assert.equal(allow('k', 2, 1000, 10), true)
  assert.equal(allow('k', 2, 1000, 20), false)
  assert.equal(allow('k', 2, 1000, 1100), true)
})
