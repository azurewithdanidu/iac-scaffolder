import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createGitHubHandlers } from '../src/lib/github/api'
import { GitHubClient } from '../src/lib/github/client'
import type { GitHubConfig } from '../src/lib/github/config'
import { GitHubStore } from '../src/lib/github/store'
import { createLandingZoneHandlers } from '../src/lib/landing-zone/api'
import { isParameterFilePath } from '../src/lib/landing-zone/model'
import { applyParameterEdits } from '../src/lib/landing-zone/parameter-edit'
import { parseTemplate, templateOf } from '../src/lib/landing-zone/template'
import { createProjectItemHandlers } from '../src/lib/project-api'
import { ProjectStore } from '../src/lib/project-store'

const origin = 'http://localhost:3000'
const config: GitHubConfig = { slug: 'example', clientId: 'id', clientSecret: 'secret', encryptionSecret: 'independent-test-secret-0123456789', origin, callbackUrl: `${origin}/api/github/callback` }
const sha1 = (text: string) => createHash('sha1').update(text).digest('hex')

const parameterFile = `using '../main.bicep'

// Hub network
param hubName = 'vnet-hub' // keep in sync with DNS
param addressSpace = [
  '10.0.0.0/16'
]
param deployBastion = true
param adminSecret = readEnvironmentVariable('ADMIN_SECRET')
param tags = {
  env: 'prod'
}
`
const template = `@description('Hub network name')
param hubName string
param addressSpace array
param deployBastion bool
@secure()
param adminSecret string
param tags object

module hub 'br/public:avm/res/network/virtual-network:0.5.1' = {
  name: 'hub'
}
module logs './modules/logs.bicep' = {
  name: 'logs'
}
`

test('parameter edits replace only the requested values and refuse anything else', () => {
  const result = applyParameterEdits(parameterFile, [{ name: 'hubName', value: "vnet-hub's" }, { name: 'addressSpace', value: ['10.1.0.0/16', '10.2.0.0/16'] }, { name: 'deployBastion', value: false }, { name: 'tags', value: { env: 'test', owner: 'net' } }])
  assert.equal(result.ok, true)
  if (!result.ok) return
  // Everything outside the replaced values is byte for byte the same: the using line, comments and the secret line.
  assert.match(result.text, /^using '\.\.\/main\.bicep'\n\n\/\/ Hub network\nparam hubName = 'vnet-hub\\'s' \/\/ keep in sync with DNS\n/)
  assert.match(result.text, /param addressSpace = \[\n  '10\.1\.0\.0\/16'\n  '10\.2\.0\.0\/16'\n\]\nparam deployBastion = false\n/)
  assert.match(result.text, /param adminSecret = readEnvironmentVariable\('ADMIN_SECRET'\)\n/)
  assert.match(result.text, /param tags = \{\n  env: 'test'\n  owner: 'net'\n\}\n$/)

  const refused = (edits: Array<{ name: string; value: never }>) => { const outcome = applyParameterEdits(parameterFile, edits); return outcome.ok ? 'ok' : outcome.error }
  assert.match(refused([{ name: 'adminSecret', value: 'x' as never }]), /uses an expression or function/)
  assert.match(refused([{ name: 'location', value: 'x' as never }]), /not set in this file/)
  assert.match(refused([{ name: 'hubName', value: 5 as never }]), /must stay a string/)
  assert.match(refused([{ name: 'deployBastion', value: 'no' as never }]), /true or false/)
  assert.match(refused([{ name: 'hubName', value: 'a' as never }, { name: 'hubName', value: 'b' as never }]), /more than once/)
  // A value that tries to smuggle in another statement stays a quoted string.
  const injected = applyParameterEdits(parameterFile, [{ name: 'hubName', value: "x'\nparam leak = readEnvironmentVariable('TOKEN')" }])
  assert.equal(injected.ok, true)
  if (injected.ok) assert.equal(injected.text.includes("\nparam leak"), false)
})

test('templates give their modules and parameters, and parameter files name the template they use', () => {
  const parsed = parseTemplate(template)
  assert.deepEqual(parsed.components.map(item => [item.symbol, item.kind, item.version]), [['hub', 'avm', '0.5.1'], ['logs', 'local', undefined]])
  assert.deepEqual(parsed.parameters.map(item => [item.name, item.type, item.secure, item.description]), [
    ['hubName', 'string', false, 'Hub network name'], ['addressSpace', 'array', false, undefined], ['deployBastion', 'bool', false, undefined], ['adminSecret', 'string', true, undefined], ['tags', 'object', false, undefined],
  ])
  assert.equal(templateOf('platform/parameters/prod.bicepparam', '../main.bicep'), 'platform/main.bicep')
  assert.equal(templateOf('prod.bicepparam', '../main.bicep'), null)
  assert.equal(templateOf('a/prod.bicepparam', 'br/public:avm/res/x:1.0.0'), null)
  assert.equal(isParameterFilePath('platform/parameters/prod.bicepparam'), true)
  for (const path of ['platform/main.bicep', '.cloudblueprint/groups/x.canvas.json', '../x.bicepparam', 'a/../b.bicepparam', '/x.bicepparam', 'x.bicepparam.bicep']) assert.equal(isParameterFilePath(path), false, path)
})

function workspace() {
  const directory = mkdtempSync(join(tmpdir(), 'cloudblueprint-lz-'))
  const database = join(directory, 'db.sqlite')
  const projects = new ProjectStore(database)
  const github = new GitHubStore(database)
  return { projects, github, close() { github.close(); projects.close(); rmSync(directory, { recursive: true, force: true }) } }
}

test('the landing zone is one project per organization, created by an owner and listed for the people who have access', () => {
  const w = workspace()
  try {
    const org = w.projects.createOrganization('olivia', 'Olivia', 'Contoso')
    w.projects.acceptOrganizationInvite('adam', 'Adam', w.projects.createOrganizationInvite(org.id, 'admin', 'olivia').token)
    w.projects.acceptOrganizationInvite('mia', 'Mia', w.projects.createOrganizationInvite(org.id, 'member', 'olivia').token)
    assert.equal(w.projects.createLandingZoneProject('adam', org.id, 'Landing zone'), 'forbidden')
    assert.equal(w.projects.createLandingZoneProject('mia', org.id, 'Landing zone'), 'forbidden')
    const created = w.projects.createLandingZoneProject('olivia', org.id, 'Landing zone')
    assert.ok(typeof created === 'object')
    if (typeof created === 'string') return
    assert.equal(w.projects.createLandingZoneProject('olivia', org.id, 'Another'), 'exists')

    // A project like any other for the people who have access: listed, and openable through the project pages, marked as the landing zone.
    assert.deepEqual(w.projects.listAccessible('olivia').map(item => [item.name, item.kind, item.role]), [['Landing zone', 'landing-zone', 'admin']])
    assert.deepEqual(w.projects.listAccessible('adam').map(item => [item.name, item.kind, item.role]), [['Landing zone', 'landing-zone', 'admin']])
    assert.deepEqual(w.projects.listAccessible('mia'), [])
    assert.deepEqual(w.projects.projectsOfOrganization(org.id).map(item => item.name), ['Landing zone'])
    assert.equal(w.projects.access('adam', created.id)?.kind, 'landing-zone')
    assert.equal(w.projects.access('mia', created.id), undefined)
    assert.equal(w.projects.isLandingZone(created.id), true)

    // Access: owners and admins, plus the people added to the project. Other organization members are not in.
    assert.deepEqual(w.projects.landingZones('olivia').map(item => item.role), ['admin'])
    assert.deepEqual(w.projects.landingZones('adam').map(item => item.role), ['admin'])
    assert.deepEqual(w.projects.landingZones('mia'), [])
    w.projects.acceptInvite('dave', 'Dave', w.projects.createInvite(created.id, 'developer', 'olivia').token)
    assert.deepEqual(w.projects.landingZones('dave').map(item => [item.role, item.organizationName]), [['developer', 'Contoso']])
    assert.deepEqual(w.projects.listAccessible('dave').map(item => [item.name, item.role]), [['Landing zone', 'developer']])
    assert.equal(w.projects.landingZone('mia', created.id), undefined)

    // The organization cannot be deleted while it has a landing zone, and its repository link goes with it.
    w.github.linkLandingZone(org.id, 'olivia', 15, { id: 24, installationId: 12, fullName: 'example/lz', private: true })
    assert.equal(w.projects.deleteOrganization(org.id), 'not-empty')
    assert.equal(w.projects.delete('olivia', created.id), true)
    assert.equal(w.projects.deleteOrganization(org.id), 'deleted')
    assert.equal(w.github.getLandingZoneLink(org.id), null)
  } finally {
    w.close()
  }
})

test('owners link the landing zone repository, and everyone with access changes parameter files only, through pull requests approved by admins', async () => {
  const w = workspace()
  const files = new Map<string, { sha: string; content: string }>()
  const put = (path: string, content: string) => files.set(path, { sha: sha1(content), content })
  const head = 'a'.repeat(40)
  const state = { committed: [] as Array<{ path: string; content?: string }>, branch: '', pullBody: '', pull: { state: 'open', merged: false, sha: 'f'.repeat(40) }, treeReads: 0 }
  let user: { id: string; name?: string } | null = null
  const fetchGitHub: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (url.pathname === '/user') return Response.json({ id: 15, login: 'olivia' })
    if (url.pathname === '/user/installations') return Response.json({ installations: [{ id: 12 }] })
    if (url.pathname === '/user/installations/12/repositories') return Response.json({ repositories: [{ id: 24, full_name: 'example/lz', private: true }] })
    if (url.pathname === '/installation/repositories') return Response.json({ repositories: [{ id: 24, full_name: 'example/lz', private: true }] })
    if (url.pathname === '/repos/example/lz') return Response.json({ default_branch: 'main' })
    if (url.pathname === '/repos/example/lz/commits/main') return Response.json({ sha: head, commit: { tree: { sha: 'b'.repeat(40) } } })
    if (url.pathname === `/repos/example/lz/git/trees/${'b'.repeat(40)}`) {
      state.treeReads++
      return Response.json({ truncated: false, tree: Array.from(files, ([path, file]) => ({ path, type: 'blob', mode: '100644', sha: file.sha, size: Buffer.byteLength(file.content) })) })
    }
    const blob = Array.from(files.values()).find(file => url.pathname.endsWith(`/git/blobs/${file.sha}`))
    if (blob) return Response.json({ sha: blob.sha, size: Buffer.byteLength(blob.content), encoding: 'base64', content: Buffer.from(blob.content).toString('base64') })
    if (url.pathname === '/repos/example/lz/git/trees' && method === 'POST') { state.committed = body.tree.map((entry: { path: string; content?: string }) => ({ path: entry.path, content: entry.content })); return Response.json({ sha: 'c'.repeat(40) }, { status: 201 }) }
    if (url.pathname === '/repos/example/lz/git/commits') return Response.json({ sha: 'd'.repeat(40) }, { status: 201 })
    if (url.pathname === '/repos/example/lz/git/refs') { state.branch = body.ref.replace('refs/heads/', ''); return Response.json({ ref: body.ref, object: { sha: body.sha } }, { status: 201 }) }
    if (url.pathname === '/repos/example/lz/pulls' && method === 'POST') { state.pullBody = body.body; state.pull = { state: 'open', merged: false, sha: 'f'.repeat(40) }; return Response.json({ html_url: 'https://github.com/example/lz/pull/7', number: 7 }, { status: 201 }) }
    if (url.pathname === '/repos/example/lz/pulls/7' && method === 'GET') return Response.json({ number: 7, state: state.pull.state, merged: state.pull.merged, html_url: 'https://github.com/example/lz/pull/7', title: 'Update', mergeable_state: 'clean', head: { sha: state.pull.sha, ref: state.branch }, base: { ref: 'main' } })
    if (url.pathname === '/repos/example/lz/pulls/7/merge') { state.pull = { ...state.pull, state: 'closed', merged: true }; return Response.json({ merged: true }) }
    if (url.pathname === '/repos/example/lz/pulls/7' && method === 'PATCH') { state.pull = { ...state.pull, state: 'closed' }; return Response.json({}) }
    if (url.pathname.startsWith('/repos/example/lz/git/refs/heads/') && method === 'DELETE') return new Response(null, { status: 204 })
    throw new Error(`Unexpected GitHub request: ${method} ${url.pathname}`)
  }
  let appConfigured = true
  const handlers = createLandingZoneHandlers({
    identity: async () => user,
    config: () => config,
    github: () => w.github,
    projects: () => w.projects,
    client: token => { assert.equal(token, 'user-token'); return new GitHubClient(token, fetchGitHub) },
    installationClient: async (installationId, repositoryName) => { assert.equal(installationId, 12); assert.equal(repositoryName, 'lz'); return appConfigured ? new GitHubClient('installation-token', fetchGitHub) : null },
  })
  const call = (handler: (request: Request, id: string) => Promise<Response>, id: string, method = 'GET', body?: object, from = origin) =>
    handler(new Request(`${origin}/x`, { method, headers: { origin: from, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), id)
  try {
    put('README.md', 'x')
    put('platform/main.bicep', template)
    put('platform/parameters/prod.bicepparam', parameterFile)
    put('platform/modules/logs.bicep', "module inner 'br/public:avm/res/storage/storage-account:0.14.3' = {\n  name: 'inner'\n  params: { name: 'stlogs' }\n}\n")
    put('platform/parameters/test.bicepparam', parameterFile.replace('vnet-hub', 'vnet-hub-test'))
    const org = w.projects.createOrganization('olivia', 'Olivia', 'Contoso')
    w.projects.acceptOrganizationInvite('adam', 'Adam', w.projects.createOrganizationInvite(org.id, 'admin', 'olivia').token)
    w.projects.acceptOrganizationInvite('mia', 'Mia', w.projects.createOrganizationInvite(org.id, 'member', 'olivia').token)
    await w.github.saveConnection('olivia', { id: 15, login: 'olivia' }, 'user-token', 3600, config.encryptionSecret)
    const linkBody = { installationId: 12, repositoryId: 24 }

    // Linking the central repository: owners only, from the organization's installation.
    user = { id: 'adam', name: 'Adam' }
    assert.equal((await call(handlers.organizationLink, org.id, 'PUT', linkBody)).status, 403)
    assert.equal((await call(handlers.organizationStatus, org.id)).status, 200)
    user = { id: 'mia', name: 'Mia' }
    assert.equal((await call(handlers.organizationStatus, org.id)).status, 403)
    user = { id: 'olivia', name: 'Olivia' }
    assert.equal((await call(handlers.organizationLink, org.id, 'PUT', linkBody, 'https://evil.example')).status, 403)
    w.github.bindInstallationOfOrganization(org.id, 99)
    assert.equal((await call(handlers.organizationLink, org.id, 'PUT', linkBody)).status, 409)
    assert.deepEqual((await (await call(handlers.organizationRepositories, org.id)).json()).repositories, [])
    const other = w.projects.createOrganization('olivia', 'Olivia', 'Fabrikam')
    assert.equal(w.github.installationOfOrganization(other.id), null)
    assert.equal(w.projects.landingZoneOf(other.id), undefined)
    const linked = await call(handlers.organizationLink, other.id, 'PUT', linkBody)
    assert.equal(linked.status, 200)
    assert.equal(w.github.installationOfOrganization(other.id), 12)
    assert.equal(w.github.getLandingZoneLink(other.id)?.fullName, 'example/lz')
    // Linking the repository creates the landing zone project, with the owner as its admin.
    const created = w.projects.landingZoneOf(other.id)
    assert.equal((await linked.json()).project.id, created?.id)
    assert.deepEqual(w.projects.landingZones('olivia').map(item => [item.organizationName, item.role]), [['Fabrikam', 'admin']])
    // Unlinking removes the project with it.
    assert.equal((await call(handlers.organizationUnlink, other.id, 'DELETE')).status, 200)
    assert.equal(w.projects.landingZoneOf(other.id), undefined)
    assert.deepEqual(w.projects.landingZones('olivia'), [])

    // An installation that is already fixed is never overwritten. The first organization stays on 99, so its link is set directly below.
    w.github.bindInstallationOfOrganization(org.id, 12)
    assert.equal(w.github.installationOfOrganization(org.id), 99)
    // An organization linked before projects were created automatically: an admin who opens the landing zone list gets the project.
    w.github.linkLandingZone(org.id, 'olivia', 15, { id: 24, installationId: 12, fullName: 'example/lz', private: true })
    assert.equal(w.projects.landingZoneOf(org.id), undefined)
    user = { id: 'mia', name: 'Mia' }
    assert.deepEqual((await (await handlers.list()).json()).landingZones, [])
    assert.equal(w.projects.landingZoneOf(org.id), undefined)
    user = { id: 'adam', name: 'Adam' }
    const listed = (await (await handlers.list()).json()).landingZones as Array<{ id: string; role: string }>
    assert.deepEqual(listed.map(item => item.role), ['admin'])
    const project = { id: listed[0].id }
    assert.equal(w.projects.landingZoneOf(org.id)?.id, project.id)
    // The project works on the organization's repository: its own link is a copy, so groups and pull requests work as in any project.
    assert.deepEqual(w.github.getProjectLink(project.id), { userId: 'olivia', githubId: 15, installationId: 12, id: 24, fullName: 'example/lz', private: true })
    assert.equal(w.github.projectRole('adam', project.id), 'admin')
    user = { id: 'olivia', name: 'Olivia' }
    assert.equal((await (await call(handlers.organizationStatus, org.id)).json()).project.id, project.id)
    w.projects.acceptInvite('dave', 'Dave', w.projects.createInvite(project.id, 'developer', 'olivia').token)
    w.projects.acceptInvite('lena', 'Lena', w.projects.createInvite(project.id, 'admin', 'olivia').token)

    // Who can open it: people added to the project and organization admins, nobody else.
    user = { id: 'mia', name: 'Mia' }
    assert.equal((await call(handlers.read, project.id)).status, 404)
    user = { id: 'mallory', name: 'Mallory' }
    assert.equal((await call(handlers.read, project.id)).status, 404)
    user = { id: 'dave', name: 'Dave' }
    const read = await (await call(handlers.read, project.id)).json()
    assert.equal(read.repository.fullName, 'example/lz')
    assert.deepEqual(read.files.map((file: { path: string }) => file.path), ['platform/parameters/prod.bicepparam', 'platform/parameters/test.bicepparam'])
    assert.equal(read.files[0].template, 'platform/main.bicep')
    const names = read.files[0].params.map((item: { name: string; editable: boolean }) => [item.name, item.editable])
    assert.deepEqual(names, [['hubName', true], ['addressSpace', true], ['deployBastion', true], ['tags', true], ['adminSecret', false]])
    assert.equal(read.files[0].params[0].declared.description, 'Hub network name')
    assert.deepEqual(read.templates[0].components.map((item: { symbol: string }) => item.symbol), ['hub', 'logs'])
    assert.equal(read.files.some((file: { path: string }) => file.path.endsWith('.bicep')), false)
    // What a local module contains is read on request: Bicep files only, read-only, and only for people with access.
    const source = (path: string) => handlers.source(new Request(`${origin}/api/landing-zones/${project.id}/source?path=${encodeURIComponent(path)}`), project.id)
    const inner = await source('platform/modules/logs.bicep')
    assert.equal(inner.status, 200)
    assert.deepEqual((await inner.json()).modules.map((item: { symbol: string; kind: string; params: Array<{ name: string }> }) => [item.symbol, item.kind, item.params.map(param => param.name)]), [['inner', 'avm', ['name']]])
    for (const [path, status] of [['../x.bicep', 400], ['platform/parameters/prod.bicepparam', 400], ['', 400], ['platform/modules/missing.bicep', 404]] as const) assert.equal((await source(path)).status, status, path)
    user = { id: 'mia', name: 'Mia' }
    assert.equal((await source('platform/modules/logs.bicep')).status, 404)
    user = { id: 'dave', name: 'Dave' }
    user = { id: 'adam', name: 'Adam' }
    assert.equal((await call(handlers.read, project.id)).status, 200)

    // Saving: parameter files only.
    user = { id: 'dave', name: 'Dave' }
    const prod = read.files[0] as { path: string; sha: string }
    const save = (edits: object[], extra: object = {}) => call(handlers.save, project.id, 'PUT', { repositoryId: 24, installationId: 12, branch: 'main', edits, ...extra })
    const change = [{ path: prod.path, sha: prod.sha, changes: [{ name: 'hubName', value: 'vnet-hub-2' }, { name: 'deployBastion', value: false }] }]
    assert.equal((await save([{ path: 'platform/main.bicep', sha: files.get('platform/main.bicep')?.sha, changes: [{ name: 'hubName', value: 'x' }] }])).status, 403)
    assert.equal((await save([{ path: '.cloudblueprint/groups/x.canvas.json', sha: head, changes: [{ name: 'a', value: 1 }] }])).status, 403)
    assert.equal((await call(handlers.save, project.id, 'PUT', { repositoryId: 24, installationId: 12, branch: 'main', edits: change }, 'https://evil.example')).status, 403)
    assert.equal((await save(change, { repositoryId: 25 })).status, 409)
    assert.equal((await save([{ ...change[0], changes: [{ name: 'adminSecret', value: 'x' }] }])).status, 422)
    assert.equal((await save([{ ...change[0], changes: [{ name: 'hubName', value: 7 }] }])).status, 422)
    assert.equal((await save([{ ...change[0], sha: '9'.repeat(40) }])).status, 409)
    assert.equal((await save([{ ...change[0], changes: [{ name: 'hubName', value: 'vnet-hub' }] }])).status, 400)
    user = { id: 'mia', name: 'Mia' }
    assert.equal((await save(change)).status, 404)
    user = { id: 'dave', name: 'Dave' }
    assert.equal(state.committed.length, 0)

    const saved = await save(change)
    assert.equal(saved.status, 200)
    assert.deepEqual(state.committed.map(entry => entry.path), ['platform/parameters/prod.bicepparam'])
    assert.equal(state.committed[0].content, parameterFile.replace("'vnet-hub'", "'vnet-hub-2'").replace('deployBastion = true', 'deployBastion = false'))
    assert.match(state.branch, /^cloudblueprint\/landing-zone-\d{14}-[0-9a-f]{4}$/)
    assert.match(state.pullBody, /`platform\/parameters\/prod\.bicepparam`: `hubName`, `deployBastion`/)
    assert.equal(state.pullBody.includes('vnet-hub-2'), false)

    // Approvals: everyone with access sees the request; only landing zone admins and organization admins decide.
    const list = await (await call(handlers.pulls, project.id)).json()
    assert.deepEqual([list.canDecide, list.submissions[0].groupPath, list.submissions[0].submittedByName, list.submissions[0].status], [false, 'platform/parameters/prod.bicepparam', 'Dave', 'open'])
    const decide = (action: 'merge' | 'reject') => call(handlers.pulls, project.id, 'POST', { projectId: project.id, number: 7, action, headSha: 'f'.repeat(40) })
    assert.equal((await decide('merge')).status, 403)
    user = { id: 'lena', name: 'Lena' }
    assert.equal((await decide('merge')).status, 200)
    assert.equal(w.github.getSubmission(project.id, 7)?.status, 'merged')
    user = { id: 'mia', name: 'Mia' }
    assert.equal((await decide('reject')).status, 404)
    user = { id: 'dave', name: 'Dave' }
    put('platform/parameters/prod.bicepparam', state.committed[0].content ?? '')
    const again = await save([{ path: prod.path, sha: files.get(prod.path)?.sha, changes: [{ name: 'addressSpace', value: ['10.9.0.0/16'] }] }])
    assert.equal(again.status, 200)
    assert.equal(w.github.openSubmissionCount(project.id), 1)
    user = { id: 'adam', name: 'Adam' }
    assert.equal((await decide('reject')).status, 200)
    assert.equal(w.github.getSubmission(project.id, 7)?.status, 'rejected')
    assert.equal(w.github.openSubmissionCount(project.id), 0)

    // Without the GitHub App credentials nobody but the linker could act, so the landing zone says so.
    appConfigured = false
    user = { id: 'dave', name: 'Dave' }
    assert.equal((await (await call(handlers.read, project.id)).json()).code, 'github-app-key-missing')
    appConfigured = true

    // Unlinking waits for open pull requests, then removes the repository link and the landing zone project with its people.
    user = { id: 'dave', name: 'Dave' }
    await save([{ path: prod.path, sha: files.get(prod.path)?.sha, changes: [{ name: 'hubName', value: 'vnet-hub-3' }] }])
    user = { id: 'olivia', name: 'Olivia' }
    assert.equal((await call(handlers.organizationUnlink, org.id, 'DELETE')).status, 409)
    user = { id: 'lena', name: 'Lena' }
    assert.equal((await decide('reject')).status, 200)
    user = { id: 'olivia', name: 'Olivia' }
    assert.equal((await call(handlers.organizationUnlink, org.id, 'DELETE')).status, 200)
    assert.equal(w.github.getLandingZoneLink(org.id), null)
    assert.equal(w.projects.landingZoneOf(org.id), undefined)
    user = { id: 'dave', name: 'Dave' }
    assert.equal((await call(handlers.read, project.id)).status, 404)
    assert.deepEqual(w.projects.landingZones('dave'), [])
  } finally {
    w.close()
  }
})

test('the list of landing zones needs a sign-in but not GitHub configuration', async () => {
  const w = workspace()
  try {
    const org = w.projects.createOrganization('olivia', 'Olivia', 'Contoso')
    w.projects.createLandingZoneProject('olivia', org.id, 'Landing zone')
    let user: { id: string } | null = null
    const handlers = createLandingZoneHandlers({ identity: async () => user, config: () => null, github: () => w.github, projects: () => w.projects, client: () => { throw new Error('unused') } })
    assert.equal((await handlers.list()).status, 401)
    user = { id: 'mallory' }
    assert.deepEqual((await (await handlers.list()).json()).landingZones, [])
    user = { id: 'olivia' }
    assert.deepEqual((await (await handlers.list()).json()).landingZones.map((item: { name: string }) => item.name), ['Landing zone'])
  } finally {
    w.close()
  }
})

test('the landing zone repository cannot be changed from the project pages', async () => {
  const w = workspace()
  try {
    const org = w.projects.createOrganization('olivia', 'Olivia', 'Contoso')
    const zone = w.projects.createLandingZoneProject('olivia', org.id, 'Landing zone')
    if (typeof zone === 'string') throw new Error(zone)
    const normal = w.projects.createIn('olivia', org.id, { name: 'App', description: '' })!
    const handlers = createGitHubHandlers({ identity: async () => ({ id: 'olivia' }), config: () => config, store: () => w.github, client: () => { throw new Error('unused') } })
    const link = (projectId: string) => handlers.link(new Request(`${origin}/api/github/link`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ projectId, installationId: 12, repositoryId: 24 }) }))
    const create = (projectId: string) => handlers.createRepository(new Request(`${origin}/api/github/create-repository`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ projectId, name: 'x' }) }))
    for (const attempt of [link, create]) {
      const refused = await attempt(zone.id)
      assert.deepEqual([refused.status, (await refused.json()).code], [409, 'landing-zone-managed'])
    }
    // Other projects are not refused for this reason: they go on to the GitHub connection check, which this setup has not made.
    const other = await link(normal.id)
    assert.deepEqual([other.status, (await other.json()).code], [409, 'github-not-connected'])
    // The project cannot be deleted from its own pages either.
    const items = createProjectItemHandlers({ configured: () => true, identity: async () => ({ id: 'olivia' }), store: () => w.projects, origin: () => origin })
    const removed = await items.DELETE(new Request(`${origin}/api/projects/${zone.id}`, { method: 'DELETE', headers: { origin } }), zone.id)
    assert.equal(removed.status, 409)
    assert.equal(w.projects.isLandingZone(zone.id), true)
  } finally {
    w.close()
  }
})
