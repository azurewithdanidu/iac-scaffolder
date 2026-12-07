import assert from 'node:assert/strict'
import { generateKeyPairSync, createVerify } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { createInstallationTokens, createAppJwt, parsePrivateKey } from '../src/lib/github/app-auth'
import { createGitHubHandlers } from '../src/lib/github/api'
import { GitHubClient } from '../src/lib/github/client'
import type { GitHubConfig } from '../src/lib/github/config'
import { GitHubStore } from '../src/lib/github/store'
import { createMemberHandlers } from '../src/lib/project-api'
import { ProjectStore } from '../src/lib/project-store'
import type { CanvasModel } from '../src/lib/canvas/model'

const origin = 'http://localhost:3000'
const config: GitHubConfig = { slug: 'example', clientId: 'id', clientSecret: 'secret', encryptionSecret: 'independent-test-secret-0123456789', origin, callbackUrl: `${origin}/api/github/callback` }

function workspace() {
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-collab-test-'))
  const path = join(directory, 'profiles.sqlite')
  const projects = new ProjectStore(path)
  const github = new GitHubStore(path)
  return { directory, path, projects, github, close() { github.close(); projects.close(); rmSync(directory, { recursive: true, force: true }) } }
}

test('project roles, invitations and membership follow the admin and developer rules', () => {
  const w = workspace()
  try {
    const project = w.projects.create('alice', { name: 'Shared', description: '' })
    assert.equal(w.projects.role('alice', project.id), 'admin')
    assert.equal(w.projects.role('bob', project.id), null)
    assert.equal(w.projects.access('bob', project.id), undefined)

    const developer = w.projects.createInvite(project.id, 'developer', 'alice')
    assert.match(developer.token, /^[A-Za-z0-9_-]{43}$/)
    assert.deepEqual(w.projects.previewInvite(developer.token), { projectName: 'Shared', role: 'developer' })
    assert.equal(w.projects.previewInvite('x'.repeat(43)), undefined)
    assert.deepEqual(w.projects.acceptInvite('bob', 'Bob', developer.token), { projectId: project.id, role: 'developer' })
    assert.equal(w.projects.acceptInvite('carol', 'Carol', developer.token), 'invalid')
    assert.equal(w.projects.previewInvite(developer.token), undefined)
    assert.equal(w.projects.role('bob', project.id), 'developer')
    assert.equal(w.projects.access('bob', project.id)?.owner, false)

    // Someone who already has the invited role (or a higher one) is refused; an admin invitation to a developer promotes instead (see organizations.test.ts).
    const second = w.projects.createInvite(project.id, 'developer', 'alice')
    assert.equal(w.projects.acceptInvite('bob', 'Bob', second.token), 'already-member')
    assert.equal(w.projects.acceptInvite('alice', 'Alice', second.token), 'already-member')
    const raw = new Database(w.path)
    raw.prepare('UPDATE project_invites SET expires_at = ? WHERE token_hash IS NOT NULL AND accepted_at IS NULL').run('2000-01-01T00:00:00.000Z')
    raw.close()
    assert.equal(w.projects.acceptInvite('carol', 'Carol', second.token), 'invalid')

    assert.deepEqual(w.projects.listAccessible('bob').map(item => [item.name, item.role, item.owner]), [['Shared', 'developer', false]])
    assert.deepEqual(w.projects.listAccessible('alice').map(item => [item.role, item.owner]), [['admin', true]])
    assert.deepEqual(w.projects.members(project.id).map(member => [member.displayName, member.role, member.owner]), [['Owner', 'admin', true], ['Bob', 'developer', false]])

    assert.equal(w.projects.update('bob', project.id, { name: 'Hijack', description: '' }), undefined)
    assert.equal(w.projects.setMemberRole(project.id, 'bob', 'admin'), true)
    assert.equal(w.projects.update('bob', project.id, { name: 'By admin', description: 'ok' })?.name, 'By admin')
    assert.equal(w.projects.delete('bob', project.id), false)
    assert.equal(w.github.projectRole('bob', project.id), 'admin')
    assert.equal(w.projects.removeMember(project.id, 'bob'), true)
    assert.equal(w.github.projectRole('bob', project.id), null)
    assert.equal(w.projects.delete('alice', project.id), true)
    assert.deepEqual(w.projects.members(project.id), [])
  } finally {
    w.close()
  }
})

test('member API lets only admins invite, change roles and remove, and protects the owner', async () => {
  const w = workspace()
  let user: { id: string; name?: string } | null = null
  const handlers = createMemberHandlers({ configured: () => true, identity: async () => user, store: () => w.projects, origin: () => origin })
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', projectId: string, body?: object, from = origin) => handlers[method](
    new Request(`${origin}/api/projects/${projectId}/members`, { method, headers: { origin: from, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), projectId)
  try {
    const project = w.projects.create('alice', { name: 'Team', description: '' })
    assert.equal((await call('GET', project.id)).status, 401)
    user = { id: 'mallory', name: 'Mallory' }
    assert.equal((await call('GET', project.id)).status, 404)
    assert.equal((await call('POST', project.id, { role: 'admin' })).status, 404)
    user = { id: 'alice', name: 'Alice' }
    assert.equal((await call('POST', project.id, { role: 'admin' }, 'https://evil.example')).status, 403)
    assert.equal((await call('POST', project.id, { role: 'owner' })).status, 400)
    const created = await call('POST', project.id, { role: 'developer' })
    assert.equal(created.status, 201)
    const invite = await created.json()
    assert.match(invite.path, /^\/join\/[A-Za-z0-9_-]{43}$/)
    const token = invite.path.slice('/join/'.length)

    user = { id: 'bob', name: 'Bob' }
    const join = (value: string, from = origin) => handlers.accept(new Request(`${origin}/api/projects/join`, { method: 'POST', headers: { origin: from, 'content-type': 'application/json' }, body: JSON.stringify({ token: value }) }))
    assert.equal((await join(token, 'https://evil.example')).status, 403)
    assert.equal((await join('short')).status, 404)
    assert.equal((await handlers.preview(new Request(`${origin}/api/projects/join?token=${token}`), token)).status, 200)
    assert.deepEqual(await (await join(token)).json(), { projectId: project.id, role: 'developer' })
    assert.equal((await join(token)).status, 404)

    assert.equal((await call('POST', project.id, { role: 'admin' })).status, 403)
    assert.equal((await call('PATCH', project.id, { userId: 'bob', role: 'admin' })).status, 403)
    assert.equal((await call('DELETE', project.id, { userId: 'alice' })).status, 403)
    const view = await (await call('GET', project.id)).json()
    assert.equal(view.role, 'developer')
    assert.equal(view.members.length, 2)

    user = { id: 'alice', name: 'Alice' }
    assert.equal((await call('PATCH', project.id, { userId: 'alice', role: 'developer' })).status, 409)
    assert.equal((await call('DELETE', project.id, { userId: 'alice' })).status, 409)
    assert.equal((await call('PATCH', project.id, { userId: 'ghost', role: 'admin' })).status, 404)
    const promoted = await (await call('PATCH', project.id, { userId: 'bob', role: 'admin' })).json()
    assert.equal(promoted.members[1].role, 'admin')
    user = { id: 'bob', name: 'Bob' }
    assert.equal((await call('POST', project.id, { role: 'developer' })).status, 201)
    assert.equal((await call('DELETE', project.id, { userId: 'bob' })).status, 200)
    assert.equal((await call('GET', project.id)).status, 404)
  } finally {
    w.close()
  }
})

test('GitHub App credentials sign JWTs and installation tokens are scoped, cached and error-aware', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  assert.equal(parsePrivateKey(pem)?.asymmetricKeyType, 'rsa')
  assert.equal(parsePrivateKey(pem.replace(/\n/g, '\\n'))?.asymmetricKeyType, 'rsa')
  assert.equal(parsePrivateKey('not a key'), null)
  assert.equal(parsePrivateKey(undefined), null)
  const credentials = { appId: '12345', privateKey }
  const jwt = createAppJwt(credentials, 1_000_000)
  const [header, payload, signature] = jwt.split('.')
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()), { alg: 'RS256', typ: 'JWT' })
  assert.deepEqual(JSON.parse(Buffer.from(payload, 'base64url').toString()), { iat: 999_940, exp: 1_000_540, iss: '12345' })
  assert.equal(createVerify('RSA-SHA256').update(`${header}.${payload}`).verify(publicKey, Buffer.from(signature, 'base64url')), true)

  let calls = 0
  let status = 201
  let now = 1_000_000_000
  const request: typeof fetch = async (input, init) => {
    calls++
    assert.equal(String(input), 'https://api.github.com/app/installations/9/access_tokens')
    assert.match(String((init?.headers as Record<string, string>).Authorization), /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/)
    assert.deepEqual(JSON.parse(String(init?.body)), { repositories: ['repo'], permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' } })
    return status === 201 ? Response.json({ token: `token-${calls}`, expires_at: new Date(now + 3_600_000).toISOString() }, { status }) : new Response('{}', { status })
  }
  const token = createInstallationTokens(credentials, request, () => now)
  assert.equal(await token(9, 'repo'), 'token-1')
  assert.equal(await token(9, 'repo'), 'token-1')
  assert.equal(calls, 1)
  now += 3_600_000
  assert.equal(await token(9, 'repo'), 'token-2')
  for (const [code, pattern] of [[404, /no longer installed/], [422, /permissions/], [401, /rejected the app credentials/], [500, /did not issue/]] as const) {
    status = code
    await assert.rejects(createInstallationTokens(credentials, request, () => now)(9, 'repo'), pattern)
  }
})

test('project members use installation tokens: developers propose pull requests and only admins decide them', async () => {
  const w = workspace()
  const head = 'a'.repeat(40)
  const prHead = 'f'.repeat(40)
  let user: { id: string; name?: string } | null = null
  const log: string[] = []
  const pull = { state: 'open' as 'open' | 'closed', merged: false, sha: prHead, mergeResult: 200 }
  const fetchGitHub: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer installation-token')
    log.push(`${method} ${url.pathname}`)
    if (url.pathname === '/installation/repositories') return Response.json({ repositories: [{ id: 24, full_name: 'example/repo', private: true }] })
    if (url.pathname === '/repos/example/repo') return Response.json({ default_branch: 'main' })
    if (url.pathname === '/repos/example/repo/commits/main') return Response.json({ sha: head, commit: { tree: { sha: 'b'.repeat(40) } } })
    if (url.pathname === `/repos/example/repo/git/trees/${'b'.repeat(40)}`) return Response.json({ truncated: false, tree: [] })
    if (url.pathname === '/repos/example/repo/git/trees') return Response.json({ sha: 'c'.repeat(40) }, { status: 201 })
    if (url.pathname === '/repos/example/repo/git/commits') return Response.json({ sha: 'd'.repeat(40) }, { status: 201 })
    if (url.pathname === '/repos/example/repo/git/refs') { const body = JSON.parse(String(init?.body)); return Response.json({ ref: body.ref, object: { sha: body.sha } }, { status: 201 }) }
    if (url.pathname === '/repos/example/repo/pulls' && method === 'POST') return Response.json({ html_url: 'https://github.com/example/repo/pull/7', number: 7 }, { status: 201 })
    if (url.pathname === '/repos/example/repo/pulls/7' && method === 'GET') {
      return Response.json({ number: 7, state: pull.state, merged: pull.merged, html_url: 'https://github.com/example/repo/pull/7', title: 'Update', mergeable_state: 'clean', head: { sha: pull.sha, ref: branchName }, base: { ref: 'main' } })
    }
    if (url.pathname === '/repos/example/repo/pulls/7/merge') return Response.json({ merged: pull.mergeResult === 200 }, { status: pull.mergeResult })
    if (url.pathname === '/repos/example/repo/pulls/7' && method === 'PATCH') { pull.state = 'closed'; return Response.json({}) }
    if (url.pathname.startsWith('/repos/example/repo/git/refs/heads/') && method === 'DELETE') return new Response(null, { status: 204 })
    throw new Error(`Unexpected GitHub request: ${method} ${url.pathname}`)
  }
  let branchName = ''
  let appConfigured = true
  const handlers = createGitHubHandlers({
    identity: async () => user,
    config: () => config,
    store: () => w.github,
    client: () => { throw new Error('User tokens must not be used by members') },
    installationClient: async (installationId, repositoryName) => {
      assert.equal(installationId, 12)
      assert.equal(repositoryName, 'repo')
      return appConfigured ? new GitHubClient('installation-token', fetchGitHub) : null
    },
  })
  const design: CanvasModel = { schemaVersion: 1, resources: [], links: [], customCode: 'param x string' }
  try {
    const project = w.projects.create('alice', { name: 'Team', description: '' })
    w.projects.acceptInvite('dave', 'Dave', w.projects.createInvite(project.id, 'developer', 'alice').token)
    w.projects.acceptInvite('erin', 'Erin', w.projects.createInvite(project.id, 'admin', 'alice').token)
    assert.equal(w.github.link('alice', project.id, 15, { id: 24, installationId: 12, fullName: 'example/repo', private: true }), true)
    const put = () => handlers.iac(new Request(`${origin}/api/github/iac`, { method: 'PUT', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, path: 'infra/main.bicep', canvas: design, bicepSha: null, canvasSha: null, repositoryId: 24, installationId: 12, branch: 'main' }) }))
    const list = () => handlers.pulls(new Request(`${origin}/api/github/pulls?projectId=${project.id}`))
    const decide = (body: object, from = origin) => handlers.pulls(new Request(`${origin}/api/github/pulls`, { method: 'POST', headers: { origin: from, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, number: 7, ...body }) }))

    user = { id: 'mallory', name: 'Mallory' }
    assert.equal((await handlers.iac(new Request(`${origin}/api/github/iac?projectId=${project.id}`))).status, 404)
    assert.equal((await list()).status, 404)

    user = { id: 'dave', name: 'Dave' }
    const groups = await handlers.iac(new Request(`${origin}/api/github/iac?projectId=${project.id}`))
    assert.equal(groups.status, 200)
    assert.equal((await groups.json()).repository, 'example/repo')
    const saved = await put()
    assert.equal(saved.status, 200)
    const result = await saved.json()
    branchName = result.branch
    assert.equal(result.pullRequestNumber, 7)
    assert.equal(w.github.getSubmission(project.id, 7)?.submittedByName, 'Dave')
    assert.equal(log.some(line => line.startsWith('PUT /repos/example/repo/contents')), false)
    assert.equal(log.some(line => line.includes('/git/refs') && line.startsWith('PATCH')), false)

    const asDeveloper = await (await list()).json()
    assert.equal(asDeveloper.canDecide, false)
    assert.deepEqual(asDeveloper.submissions.map((item: { number: number; status: string; headSha: string }) => [item.number, item.status, item.headSha]), [[7, 'open', prHead]])
    assert.equal((await decide({ action: 'merge', headSha: prHead })).status, 403)
    assert.equal((await handlers.repositories(new Request(`${origin}/api/github/repositories?projectId=${project.id}`))).status, 403)
    assert.equal((await handlers.createRepository(new Request(`${origin}/api/github/create-repository`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, name: 'x' }) }))).status, 403)
    assert.equal((await handlers.link(new Request(`${origin}/api/github/repositories`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: project.id, installationId: 12, repositoryId: 24 }) }))).status, 403)

    user = { id: 'erin', name: 'Erin' }
    assert.equal((await decide({ action: 'merge', headSha: prHead }, 'https://evil.example')).status, 403)
    assert.equal((await decide({ action: 'merge' })).status, 409)
    assert.equal((await decide({ action: 'merge', headSha: '0'.repeat(40) })).status, 409)
    assert.equal(w.github.getSubmission(project.id, 7)?.status, 'open')
    pull.mergeResult = 409
    assert.equal((await decide({ action: 'merge', headSha: prHead })).status, 409)
    assert.equal(w.github.getSubmission(project.id, 7)?.status, 'open')
    pull.mergeResult = 200
    assert.equal((await decide({ action: 'merge', headSha: prHead })).status, 200)
    const merged = w.github.getSubmission(project.id, 7)
    assert.deepEqual([merged?.status, merged?.decidedByName], ['merged', 'Erin'])
    assert.equal(log.some(line => line === `DELETE /repos/example/repo/git/refs/heads/${branchName}`), true)
    assert.equal((await decide({ action: 'reject' })).status, 409)

    user = { id: 'dave', name: 'Dave' }
    w.github.recordSubmission({ projectId: project.id, prNumber: 7, branch: branchName, groupPath: 'infra/main.bicep', userId: 'dave', userName: 'Dave' })
    pull.merged = false
    pull.state = 'open'
    user = { id: 'alice', name: 'Alice' }
    assert.equal((await decide({ action: 'reject' })).status, 200)
    assert.equal(pull.state, 'closed')
    assert.equal(w.github.getSubmission(project.id, 7)?.status, 'rejected')

    w.github.recordSubmission({ projectId: project.id, prNumber: 7, branch: branchName, groupPath: 'infra/main.bicep', userId: 'dave', userName: 'Dave' })
    pull.state = 'closed'
    pull.merged = true
    const synced = await (await list()).json()
    assert.equal(synced.canDecide, true)
    assert.equal(synced.submissions[0].status, 'merged')

    appConfigured = false
    user = { id: 'dave', name: 'Dave' }
    const missing = await handlers.iac(new Request(`${origin}/api/github/iac?projectId=${project.id}`))
    assert.equal(missing.status, 409)
    assert.equal((await missing.json()).code, 'github-app-key-missing')
  } finally {
    w.close()
  }
})
