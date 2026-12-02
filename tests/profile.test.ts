import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { getAuthOptions } from '../src/lib/auth'
import { createProfileHandlers } from '../src/lib/profile-api'
import { ProfileStore } from '../src/lib/profile-store'

test('sign-in configuration fails closed and verifies external tenant claims', async () => {
  const keys = ['ENTRA_EXTERNAL_TENANT_SUBDOMAIN', 'ENTRA_EXTERNAL_TENANT_ID', 'ENTRA_EXTERNAL_CLIENT_ID', 'ENTRA_EXTERNAL_CLIENT_SECRET', 'NEXTAUTH_SECRET', 'NEXTAUTH_URL'] as const
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  try {
    for (const key of keys) delete process.env[key]
    assert.equal(getAuthOptions(), null)
    Object.assign(process.env, {
      ENTRA_EXTERNAL_TENANT_SUBDOMAIN: 'example',
      ENTRA_EXTERNAL_TENANT_ID: '00000000-0000-0000-0000-000000000001',
      ENTRA_EXTERNAL_CLIENT_ID: '00000000-0000-0000-0000-000000000002',
      ENTRA_EXTERNAL_CLIENT_SECRET: 'example-secret',
      NEXTAUTH_SECRET: 'a'.repeat(32),
      NEXTAUTH_URL: 'http://localhost:3000',
    })
    const options = getAuthOptions()
    assert.ok(options)
    const provider = options.providers[0]
    assert.ok(provider.type === 'oauth')
    assert.deepEqual(provider.checks, ['pkce', 'state', 'nonce'])
    const signIn = options.callbacks?.signIn
    assert.ok(signIn)
    const user = { id: 'user' }
    const validClaims = { sub: 'subject', tid: process.env.ENTRA_EXTERNAL_TENANT_ID }
    const wrongTenant = { sub: 'subject', tid: 'other-tenant' }
    const missingSubject = { sub: '', tid: process.env.ENTRA_EXTERNAL_TENANT_ID }
    assert.equal(await signIn({ user, account: null, profile: validClaims }), true)
    assert.equal(await signIn({ user, account: null, profile: wrongTenant }), false)
    assert.equal(await signIn({ user, account: null, profile: missingSubject }), false)
    process.env.NEXTAUTH_URL = 'http://example.com'
    assert.equal(getAuthOptions(), null)
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  }
})

test('profile requests require a session, same-origin writes, and valid input', async () => {
  const store = new ProfileStore(':memory:')
  let user: { id: string; name: string } | null = null
  const handlers = createProfileHandlers({
    configured: () => true,
    identity: async () => user,
    store: () => store,
    origin: () => 'http://localhost:3000',
  })
  const put = (body: object, origin = 'http://localhost:3000') => handlers.PUT(new Request('http://localhost:3000/api/profile', {
    method: 'PUT',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
  try {
    assert.equal((await handlers.GET()).status, 401)
    assert.equal((await put({ displayName: 'Name', preferredRegion: '' })).status, 401)
    user = { id: 'alice', name: 'Alice' }
    assert.equal((await put({ displayName: 'Name', preferredRegion: '' }, 'https://other.example')).status, 403)
    assert.equal((await put({ displayName: 'Name', preferredRegion: 'east us' })).status, 400)
    assert.equal((await put({ id: 'bob', displayName: 'Name', preferredRegion: 'eastus' })).status, 400)
    assert.equal((await put({ displayName: 'Alice updated', preferredRegion: 'eastus' })).status, 200)
    user = { id: 'bob', name: 'Bob' }
    const result = await (await handlers.GET()).json()
    assert.deepEqual(result.profile, { displayName: 'Bob', preferredRegion: '' })
  } finally {
    store.close()
  }
})

test('profiles persist across restarts without sharing data between users', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-profile-test-'))
  const path = join(directory, 'profiles.sqlite')
  let store = new ProfileStore(path)
  try {
    store.update('alice', { displayName: 'Alice', preferredRegion: 'eastus' })
    store.update('bob', { displayName: 'Bob', preferredRegion: 'westeurope' })
    store.close()
    store = new ProfileStore(path)
    assert.deepEqual(store.getOrCreate('alice', 'Other'), { displayName: 'Alice', preferredRegion: 'eastus' })
    assert.deepEqual(store.getOrCreate('bob', 'Other'), { displayName: 'Bob', preferredRegion: 'westeurope' })
  } finally {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

