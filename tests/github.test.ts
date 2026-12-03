import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { encode } from 'next-auth/jwt'
import { generateBicep } from '../src/lib/canvas/generate'
import type { CanvasModel } from '../src/lib/canvas/model'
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

test('GitHub IaC API enforces access, safe paths and saves canvas groups through a pull request branch', async () => {
  const directory = join(process.cwd(), '.cache', `github-iac-test-${randomUUID()}`)
  mkdirSync(directory, { recursive: true })
  const database = join(directory, 'profiles.sqlite')
  const projects = new ProjectStore(database)
  const store = new GitHubStore(database)
  const project = projects.create('alice', { name: 'IaC project', description: '' })
  const initialSha = '1'.repeat(40)
  const canvasFileSha = '6'.repeat(40)
  const files = new Map([
    ['infra/main.bicep', { sha: initialSha, content: 'param location string = \'westus2\'\n', mode: '100644' }],
  ])
  let user: { id: string } | null = null
  let githubId = 15
  let repositoryAccessible = true
  let truncated = false
  let symlink = false
  let largeFile = false
  let contentsPermissionDenied = false
  let pullsAllowed = true
  let branch = 'feature/iac'
  let emptyRepository = false
  let commitError: { status: number; body: unknown } | null = null
  const commits: Array<{ branch: string; files: Map<string, string>; parent: string }> = []
  let pendingTree: Map<string, string> | null = null
  let readmeWrites = 0
  const deleted: string[] = []
  const fetchGitHub: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (url.pathname === '/user') return Response.json({ id: githubId, login: 'example' })
    if (url.pathname === '/user/installations') return Response.json({ installations: [{ id: 12 }] })
    if (url.pathname === '/user/installations/12/repositories') {
      return Response.json({ repositories: repositoryAccessible ? [
        { id: 24, full_name: 'example/repo', private: true },
        { id: 25, full_name: 'example/other', private: true },
      ] : [] })
    }
    if (url.pathname === '/repos/example/repo') return Response.json({ default_branch: branch })
    if (url.pathname === `/repos/example/repo/commits/${encodeURIComponent(branch)}`) {
      if (commitError) return Response.json(commitError.body, { status: commitError.status })
      if (emptyRepository) return Response.json({ message: 'Git Repository is empty.' }, { status: 409 })
      return Response.json({ sha: 'a'.repeat(40), commit: { tree: { sha: 'b'.repeat(40) } } })
    }
    if (url.pathname === '/repos/example/repo/git/trees/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb') {
      if (contentsPermissionDenied) return new Response('{}', { status: 403 })
      const tree = Array.from(files.entries()).map(([path, file]) => ({
        path, type: 'blob', mode: file.mode, sha: file.sha,
        size: largeFile && path === 'infra/main.bicep' ? 1024 * 1024 + 1 : Buffer.byteLength(file.content),
      }))
      if (symlink) {
        tree.push({ path: 'links/main.bicep', type: 'blob', mode: '120000', sha: '4'.repeat(40), size: 12 })
        tree.push({ path: 'symlink-dir', type: 'blob', mode: '120000', sha: '5'.repeat(40), size: 12 })
      }
      return Response.json({ truncated, tree })
    }
    const blob = Array.from(files.values()).find(file => url.pathname.endsWith(`/git/blobs/${file.sha}`))
    if (blob) {
      return Response.json({
        sha: blob.sha, size: Buffer.byteLength(blob.content), encoding: 'base64',
        content: Buffer.from(blob.content, 'utf8').toString('base64'),
      })
    }
    if (url.pathname === '/repos/example/repo/contents/.cloudblueprint/README.md') {
      readmeWrites++
      return Response.json({ content: { path: '.cloudblueprint/README.md', sha: '7'.repeat(40) } }, { status: 201 })
    }
    if (url.pathname.startsWith('/repos/example/repo/git/refs/heads/') && init?.method === 'DELETE') {
      const removed = decodeURIComponent(url.pathname.slice('/repos/example/repo/git/refs/heads/'.length))
      deleted.push(removed)
      const index = commits.findIndex(item => item.branch === removed)
      if (index >= 0) commits.splice(index, 1)
      return new Response(null, { status: 204 })
    }
    if (url.pathname === '/repos/example/repo/git/trees' && init?.method === 'POST') {
      assert.equal(body.base_tree, 'b'.repeat(40))
      pendingTree = new Map(body.tree.map((entry: { path: string; content: string; mode: string }) => {
        assert.equal(entry.mode, '100644')
        return [entry.path, entry.content]
      }))
      return Response.json({ sha: 'c'.repeat(40) }, { status: 201 })
    }
    if (url.pathname === '/repos/example/repo/git/commits' && init?.method === 'POST') {
      assert.deepEqual(body.parents, ['a'.repeat(40)])
      assert.equal(body.tree, 'c'.repeat(40))
      return Response.json({ sha: 'd'.repeat(40) }, { status: 201 })
    }
    if (url.pathname === '/repos/example/repo/git/refs' && init?.method === 'POST') {
      assert.match(body.ref, /^refs\/heads\/cloudblueprint\/[a-z0-9-]+$/)
      assert.ok(pendingTree)
      commits.push({ branch: body.ref.slice('refs/heads/'.length), files: pendingTree, parent: 'a'.repeat(40) })
      pendingTree = null
      return Response.json({ ref: body.ref, object: { sha: body.sha } }, { status: 201 })
    }
    if (url.pathname === '/repos/example/repo/pulls' && init?.method === 'POST') {
      assert.equal(body.base, branch)
      if (!pullsAllowed) return new Response('{}', { status: 403 })
      return Response.json({ html_url: 'https://github.com/example/repo/pull/7', number: 7 }, { status: 201 })
    }
    throw new Error(`Unexpected GitHub request: ${init?.method ?? 'GET'} ${url.pathname}`)
  }
  const handlers = createGitHubHandlers({
    identity: async () => user,
    config: () => config,
    store: () => store,
    client: token => new GitHubClient(token, fetchGitHub),
  })
  const get = (projectId = project.id, path?: string) => {
    const query = new URLSearchParams({ projectId })
    if (path !== undefined) query.set('path', path)
    return handlers.iac(new Request(`http://localhost:3000/api/github/iac?${query}`))
  }
  const design: CanvasModel = {
    schemaVersion: 1, links: [], customCode: '',
    resources: [{ id: 'storage', module: 'avm/res/storage/storage-account', version: '0.33.3', deploymentName: 'storage', position: { x: 0, y: 0 }, params: { name: { mode: 'value', value: 'stdemo' } } }],
  }
  const put = (body: object, origin = config.origin) => handlers.iac(new Request('http://localhost:3000/api/github/iac', {
    method: 'PUT',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ repositoryId: 24, installationId: 12, branch: 'feature/iac', canvas: design, bicepSha: null, canvasSha: null, ...body }),
  }))
  try {
    assert.equal((await get()).status, 401)
    await store.saveConnection('alice', { id: 15, login: 'example' }, 'test-access-token', 3600, config.encryptionSecret)
    user = { id: 'alice' }
    const unlinked = await get()
    assert.equal(unlinked.status, 409)
    assert.equal((await unlinked.json()).code, 'repository-not-linked')
    assert.equal(store.link('alice', project.id, 15, { id: 24, installationId: 12, fullName: 'example/repo', private: true }), true)

    assert.equal((await get('00000000-0000-4000-8000-000000000000')).status, 404)
    assert.equal((await get(project.id, '../secret/main.bicep')).status, 400)
    assert.equal((await put({ projectId: project.id, path: 'infra/../main.bicep' })).status, 400)
    assert.equal((await put({ projectId: project.id, path: 'bad\ud800/main.bicep' })).status, 400)
    assert.equal((await put({ projectId: project.id, path: 'new/main.bicep' }, 'https://other.example')).status, 403)
    assert.equal((await put({ projectId: project.id, path: 'new/main.bicep', branch: undefined })).status, 400)
    assert.equal((await put({ projectId: project.id, path: 'new/main.bicep', canvas: { ...design, extra: true } })).status, 400)
    assert.equal((await put({ projectId: project.id, path: 'new/main.bicep', canvas: { ...design, customCode: 'x'.repeat(1024 * 1024 + 1) } })).status, 400)
    const broken = await put({ projectId: project.id, path: 'new/main.bicep', canvas: { ...design, links: [{ id: 'pe', rule: 'vnet-integration', source: 'storage', target: 'missing', settings: { subnet: { name: 'snet' } } }] } })
    assert.equal(broken.status, 422)
    assert.match((await broken.json()).error, /no longer exists/)

    const listing = await get()
    assert.deepEqual(await listing.json(), {
      groups: [{ path: 'infra/main.bicep', sha: initialSha }], empty: false, repository: 'example/repo', repositoryId: 24, installationId: 12, branch: 'feature/iac',
    })
    const loaded = await (await get(project.id, 'infra/main.bicep')).json()
    assert.equal(loaded.canvas, null)
    assert.equal(loaded.content, 'param location string = \'westus2\'\n')
    assert.equal(loaded.contentHash, createHash('sha256').update(loaded.content).digest('hex'))
    assert.equal(JSON.stringify(loaded).includes('test-access-token'), false)

    contentsPermissionDenied = true
    const permissionError = await get()
    assert.equal(permissionError.status, 403)
    assert.match((await permissionError.json()).error, /Contents: read.*Contents: write/)
    contentsPermissionDenied = false

    assert.equal((await put({ projectId: project.id, path: 'infra/main.bicep' })).status, 409)
    assert.equal((await put({ projectId: project.id, path: 'infra/main.bicep', bicepSha: '9'.repeat(40) })).status, 409)
    assert.equal((await put({ projectId: project.id, path: 'infra/main.bicep', bicepSha: initialSha, installationId: 999 })).status, 409)
    branch = 'changed'
    commitError = { status: 404, body: {} }
    assert.equal((await put({ projectId: project.id, path: 'infra/main.bicep', bicepSha: initialSha })).status, 409)
    branch = 'feature/iac'
    commitError = null
    assert.equal(commits.length, 0)

    const saved = await put({ projectId: project.id, path: 'infra/main.bicep', bicepSha: initialSha })
    assert.equal(saved.status, 200)
    const result = await saved.json()
    assert.equal(result.pullRequestUrl, 'https://github.com/example/repo/pull/7')
    assert.match(result.branch, /^cloudblueprint\/infra-\d{14}-[a-f0-9]{4}$/)
    assert.equal(result.pullRequestNumber, 7)
    assert.equal(result.compareUrl, undefined)
    const commit = commits[0]
    assert.equal(commit.branch, result.branch)
    const generated = generateBicep(design).content
    assert.equal(commit.files.get('infra/main.bicep'), generated)
    const savedCanvas = JSON.parse(commit.files.get('.cloudblueprint/groups/infra/main.bicep.canvas.json') ?? '{}')
    assert.equal(savedCanvas.generatedHash, createHash('sha256').update(generated).digest('hex'))
    assert.deepEqual({ ...savedCanvas, generatedHash: undefined }, { ...design, generatedHash: undefined })
    assert.equal(files.get('infra/main.bicep')?.sha, initialSha)

    files.set('.cloudblueprint/groups/infra/main.bicep.canvas.json', { sha: canvasFileSha, content: commit.files.get('.cloudblueprint/groups/infra/main.bicep.canvas.json') ?? '', mode: '100644' })
    const withCanvas = await (await get(project.id, 'infra/main.bicep')).json()
    assert.equal(withCanvas.canvas.sha, canvasFileSha)
    assert.equal((await put({ projectId: project.id, path: 'infra/main.bicep', bicepSha: initialSha })).status, 409)
    pullsAllowed = false
    const blocked = await put({ projectId: project.id, path: 'infra/main.bicep', bicepSha: initialSha, canvasSha: canvasFileSha })
    assert.equal(blocked.status, 502)
    const blockedBody = await blocked.json()
    assert.equal(blockedBody.code, 'pull-request-failed')
    assert.match(blockedBody.error, /nothing was saved/)
    assert.equal(deleted.length, 1)
    assert.match(deleted[0], /^cloudblueprint\/infra-/)
    pullsAllowed = true
    assert.equal(commits.length, 1)

    emptyRepository = true
    assert.deepEqual(await (await get()).json(), { groups: [], empty: true, repository: 'example/repo', repositoryId: 24, installationId: 12, branch: 'feature/iac' })
    assert.equal((await get(project.id, 'main.bicep')).status, 404)
    assert.equal((await put({ projectId: project.id, path: 'main.bicep', bicepSha: initialSha })).status, 409)
    const first = await put({ projectId: project.id, path: 'main.bicep' })
    assert.equal(first.status, 409)
    assert.equal((await first.json()).code, 'repository-empty')
    assert.equal(readmeWrites, 0)
    emptyRepository = false

    for (const error of [
      { status: 409, body: { message: 'Not empty' } },
      { status: 409, body: {} },
      { status: 404, body: { message: 'Git Repository is empty.' } },
    ]) {
      commitError = error
      assert.notEqual((await get()).status, 200)
      assert.notEqual((await put({ projectId: project.id, path: 'another/main.bicep' })).status, 200)
    }
    commitError = null
    assert.equal(commits.length, 1)

    truncated = true
    assert.equal((await get()).status, 502)
    truncated = false
    symlink = true
    assert.equal((await get()).status, 422)
    assert.equal((await get(project.id, 'links/main.bicep')).status, 422)
    assert.equal((await put({ projectId: project.id, path: 'symlink-dir/main.bicep' })).status, 422)
    symlink = false
    largeFile = true
    assert.equal((await get()).status, 413)
    assert.equal((await get(project.id, 'infra/main.bicep')).status, 413)
    largeFile = false

    repositoryAccessible = false
    const revoked = await get()
    assert.equal(revoked.status, 403)
    assert.equal((await revoked.json()).code, 'repository-unavailable')
    repositoryAccessible = true
    user = { id: 'bob' }
    assert.equal((await get()).status, 404)
    user = { id: 'alice' }
    githubId = 99
    const changed = await get()
    assert.equal(changed.status, 409)
    assert.equal((await changed.json()).code, 'github-not-connected')
    store.disconnect('alice')
    assert.equal((await (await get()).json()).code, 'github-not-connected')
    assert.equal(commits.length, 1)
  } finally {
    store.close()
    projects.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

test('IaC write failures with uncertain outcomes require checking before retry', async () => {
  const fetches: Array<typeof fetch> = [
    async () => { throw new Error('connection lost') },
    async () => new Response('{}', { status: 500 }),
    async () => new Response('invalid json', { status: 200 }),
    async () => Response.json({ content: { path: 'other/main.bicep', sha: 'a'.repeat(40) } }),
  ]
  for (const fetchGitHub of fetches) {
    const client = new GitHubClient('test-token', fetchGitHub)
    await assert.rejects(client.updateIacFile('example/repo', 'main', 'main.bicep', 'content', null),
      /did not confirm whether the file was saved.*check the file before retrying/i)
  }
})
