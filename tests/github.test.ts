import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { encode } from 'next-auth/jwt'
import { createGitHubHandlers } from '../src/lib/github/api'
import { GitHubClient } from '../src/lib/github/client'
import type { GitHubConfig } from '../src/lib/github/config'
import { beginGitHubAuthorization, verifyGitHubState } from '../src/lib/github/oauth'
import { GitHubStore } from '../src/lib/github/store'
import { ProjectStore } from '../src/lib/project-store'

const config: GitHubConfig = {
  slug: 'example',
  clientId: 'test-client-id',
  clientSecret: 'test-client-secret',
  encryptionSecret: 'independent-test-secret-0123456789',
  origin: 'http://localhost:3000',
  callbackUrl: 'http://localhost:3000/api/github/callback',
}

test('GitHub OAuth uses PKCE and rejects mismatched, cross-user and expired state', async () => {
  const { url, cookie } = await beginGitHubAuthorization(config, 'alice')
  const params = new URL(url).searchParams
  const state = params.get('state')
  assert.ok(state)
  assert.equal(params.get('code_challenge_method'), 'S256')
  assert.equal(params.get('scope'), 'offline_access')
  assert.ok(params.get('code_challenge'))
  const verified = await verifyGitHubState(config, 'alice', state, cookie)
  assert.ok(verified.verifier.length >= 43)
  assert.equal(verified.returnTo, 'projects')
  await assert.rejects(verifyGitHubState(config, 'bob', state, cookie))
  await assert.rejects(verifyGitHubState(config, 'alice', 'wrong-state', cookie))
  const expired = await encode({ secret: config.encryptionSecret, maxAge: -60, token: { userId: 'alice', state, verifier: 'v'.repeat(43) } })
  await assert.rejects(verifyGitHubState(config, 'alice', state, expired))
})

test('GitHub OAuth returns to the profile only for a valid user-bound state', async () => {
  const { url, cookie } = await beginGitHubAuthorization(config, 'alice', 'profile')
  const state = new URL(url).searchParams.get('state')
  assert.ok(state)
  assert.equal((await verifyGitHubState(config, 'alice', state, cookie)).returnTo, 'profile')
  await assert.rejects(verifyGitHubState(config, 'bob', state, cookie))
  const invalid = await encode({ secret: config.encryptionSecret, maxAge: 600, token: { userId: 'alice', state, verifier: 'v'.repeat(43), returnTo: 'https://other.example' } })
  await assert.rejects(verifyGitHubState(config, 'alice', state, invalid))
})

test('GitHub tokens are encrypted and repository links enforce user and installation access', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-github-test-'))
  const path = join(directory, 'profiles.sqlite')
  const projects = new ProjectStore(path)
  const store = new GitHubStore(path)
  const project = projects.create('alice', { name: 'Project', description: '' })
  let user: { id: string } | null = null
  let revoked = false
  const fetchGitHub: typeof fetch = async input => {
    if (revoked) return new Response('{}', { status: 401 })
    const url = new URL(String(input))
    if (url.pathname === '/user') return Response.json({ id: 15, login: 'example' })
    if (url.pathname === '/user/installations') return Response.json({ installations: [{ id: 12 }] })
    if (url.pathname === '/user/installations/12/repositories') {
      return Response.json({ repositories: [{ id: 24, full_name: 'example/repo', private: true }] })
    }
    return new Response('{}', { status: 404 })
  }
  const handlers = createGitHubHandlers({
    identity: async () => user,
    config: () => config,
    store: () => store,
    client: token => new GitHubClient(token, fetchGitHub),
  })

  const link = (projectId: string, repositoryId: number, origin = config.origin) => handlers.link(new Request('http://localhost:3000/api/github/repositories', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ projectId, installationId: 12, repositoryId }),
  }))
  try {
    assert.equal((await handlers.status()).status, 401)
    await store.saveConnection('alice', { id: 15, login: 'example' }, 'test-access-token', 3600, config.encryptionSecret)
    const stored = await store.getConnection('alice', config.encryptionSecret)
    assert.equal(stored?.accessToken, 'test-access-token')
    assert.ok(stored && !stored.encryptedToken.includes('test-access-token'))
    await assert.rejects(store.getConnection('alice', 'wrong-test-secret-0123456789abcdef'))
    user = { id: 'alice' }
    assert.equal((await link(project.id, 24, 'https://other.example')).status, 403)
    assert.equal((await link(project.id, 999)).status, 403)
    assert.equal((await link(project.id, 24)).status, 200)
    const list = await handlers.repositories(new Request(`http://localhost:3000/api/github/repositories?projectId=${project.id}`))
    const body = await list.json()
    assert.equal(body.linked.accessible, true)
    assert.equal(JSON.stringify(body).includes('test-access-token'), false)
    user = { id: 'bob' }
    assert.equal((await handlers.repositories(new Request(`http://localhost:3000/api/github/repositories?projectId=${project.id}`))).status, 404)
    assert.equal((await link(project.id, 24)).status, 404)
    user = { id: 'alice' }
    revoked = true
    assert.equal((await (await handlers.status()).json()).reason, 'revoked')
    assert.equal((await link(project.id, 24)).status, 401)
  } finally {
    store.close()
    projects.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('repository picker reads every installation and repository page', async () => {
  const fetchGitHub: typeof fetch = async input => {
    const url = new URL(String(input))
    if (url.pathname === '/user/installations') {
      return Response.json({ installations: url.searchParams.get('page') === '1' ? [{ id: 12 }] : [] })
    }
    if (url.pathname === '/user/installations/12/repositories') {
      const start = url.searchParams.get('page') === '1' ? 1 : 101
      const count = start === 1 ? 100 : 1
      return Response.json({ repositories: Array.from({ length: count }, (_, index) => ({
        id: start + index, full_name: `example/repo-${start + index}`, private: true,
      })) })
    }
    throw new Error('Unexpected GitHub request')
  }
  const repositories = await new GitHubClient('test-token', fetchGitHub).repositories()
  assert.equal(repositories.length, 101)
  assert.equal(repositories[100].fullName, 'example/repo-101')
})

test('repository creation requires an owned project and creates only a private personal repository', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-create-test-'))
  const path = join(directory, 'profiles.sqlite')
  const projects = new ProjectStore(path)
  const store = new GitHubStore(path)
  const project = projects.create('alice', { name: 'Project', description: '' })
  let user: { id: string } | null = null
  let githubId = 15
  let calls = 0
  let accessible = false
  const fetchGitHub: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname === '/user') return Response.json({ id: githubId, login: 'example' })
    if (url.pathname === '/user/installations') return Response.json({ installations: [{ id: 12 }] })
    if (url.pathname === '/user/installations/12/repositories') {
      return Response.json({ repositories: accessible ? [{ id: 25, full_name: 'example/new-repo', private: true }] : [] })
    }
    assert.equal(url.pathname, '/user/repos')
    assert.equal(init?.method, 'POST')
    assert.deepEqual(JSON.parse(String(init?.body)), { name: 'new-repo', private: true, auto_init: false })
    calls++
    return Response.json({ id: 25, full_name: 'example/new-repo', private: true }, { status: 201 })
  }
  const handlers = createGitHubHandlers({
    identity: async () => user,
    config: () => config,
    store: () => store,
    client: token => new GitHubClient(token, fetchGitHub),
  })
  const create = (body: object, origin = config.origin) => handlers.createRepository(new Request('http://localhost:3000/api/github/create-repository', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
  try {
    const body = { projectId: project.id, name: 'new-repo' }
    assert.equal((await create(body)).status, 401)
    await store.saveConnection('alice', { id: 15, login: 'example' }, 'test-access-token', 3600, config.encryptionSecret)
    user = { id: 'alice' }
    assert.equal((await create(body, 'https://other.example')).status, 403)
    assert.equal((await create({ ...body, name: '../bad' })).status, 400)
    assert.equal((await create({ ...body, private: false })).status, 400)
    user = { id: 'bob' }
    assert.equal((await create(body)).status, 404)
    user = { id: 'alice' }
    githubId = 16
    assert.equal((await create(body)).status, 409)
    assert.equal(calls, 0)
    githubId = 15
    const response = await create(body)
    assert.equal(response.status, 201)
    assert.deepEqual(await response.json(), { repository: { id: 25, fullName: 'example/new-repo' } })
    assert.equal(calls, 1)
    assert.equal(store.getLink('alice', project.id), null)
    const list = () => handlers.repositories(new Request(`http://localhost:3000/api/github/repositories?projectId=${project.id}`))
    assert.deepEqual((await (await list()).json()).repositories, [])
    accessible = true
    assert.equal((await (await list()).json()).repositories[0].fullName, 'example/new-repo')
    const link = await handlers.link(new Request('http://localhost:3000/api/github/repositories', {
      method: 'POST',
      headers: { origin: config.origin, 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: project.id, installationId: 12, repositoryId: 25 }),
    }))
    assert.equal(link.status, 200)
    assert.equal(store.getLink('alice', project.id)?.fullName, 'example/new-repo')
  } finally {
    store.close()
    projects.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('repository creation reports denied and uncertain GitHub outcomes', async () => {
  const denied = new GitHubClient('test-token', async () => new Response('{}', { status: 403 }))
  await assert.rejects(denied.createPersonalRepository('repo', 'example'), /GitHub denied repository creation/)
  const duplicate = new GitHubClient('test-token', async () => new Response('{}', { status: 422 }))
  await assert.rejects(duplicate.createPersonalRepository('repo', 'example'), /already exists/)
  const timeout = new GitHubClient('test-token', async () => { throw new Error('timeout') })
  await assert.rejects(timeout.createPersonalRepository('repo', 'example'), /Check GitHub before retrying/)
  const unexpected = new GitHubClient('test-token', async () =>
    Response.json({ id: 25, full_name: 'example/repo', private: false }, { status: 201 }))
  await assert.rejects(unexpected.createPersonalRepository('repo', 'example'), /visibility on GitHub before retrying/)
})
