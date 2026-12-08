import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { GitHubClient } from '../src/lib/github/client'
import { GitHubStore } from '../src/lib/github/store'
import { createPipelineHandlers } from '../src/lib/pipelines/api'
import { PipelineStore } from '../src/lib/pipelines/store'
import { generatedMarker } from '../src/lib/pipelines/templates'
import { ProjectStore } from '../src/lib/project-store'
import type { GitHubConfig } from '../src/lib/github/config'

const origin = 'http://localhost:3000'
const config: GitHubConfig = { slug: 'x', clientId: 'x', clientSecret: 'x', encryptionSecret: 'independent-test-secret-0123456789', origin, callbackUrl: `${origin}/cb` }
const ids = { tenantId: '11111111-1111-4111-8111-111111111111', subscriptionId: '22222222-2222-4222-8222-222222222222', clientId: '33333333-3333-4333-8333-333333333333' }
const sha1 = (text: string) => createHash('sha1').update(text).digest('hex')
const draft = { name: 'Platform network', bicepPath: 'platform/main.bicep', parametersPath: 'platform/parameters/prod.bicepparam', scope: 'resourceGroup', resourceGroup: 'rg-platform', stackName: 'platform-network', branch: 'main' }

function setup() {
  const projects = new ProjectStore(':memory:')
  const store = new PipelineStore(':memory:')
  const github = new GitHubStore(':memory:')
  const org = projects.createOrganization('olivia', 'Olivia', 'Contoso')
  const project = projects.createIn('olivia', org.id, { name: 'Platform', description: '' })!
  projects.acceptInvite('dave', 'Dave', projects.createInvite(project.id, 'developer', 'olivia').token)
  projects.acceptInvite('erin', 'Erin', projects.createInvite(project.id, 'developer', 'olivia').token)
  const files = new Map<string, string>([['README.md', 'hi']])
  const git = { committed: [] as Array<{ path: string; content?: string }>, branch: '', pullBody: '', denyWrite: false, pullFails: false, deleted: [] as string[] }
  const fetchGitHub: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (url.pathname === '/repos/example/repo') return Response.json({ default_branch: 'main' })
    if (url.pathname === '/repos/example/repo/commits/main') return Response.json({ sha: 'a'.repeat(40), commit: { tree: { sha: 'b'.repeat(40) } } })
    if (url.pathname === `/repos/example/repo/git/trees/${'b'.repeat(40)}`) return Response.json({ truncated: false, tree: Array.from(files, ([path, content]) => ({ path, type: 'blob', mode: '100644', sha: sha1(content), size: Buffer.byteLength(content) })) })
    for (const content of Array.from(files.values())) if (url.pathname.endsWith(`/git/blobs/${sha1(content)}`)) return Response.json({ sha: sha1(content), size: Buffer.byteLength(content), encoding: 'base64', content: Buffer.from(content).toString('base64') })
    if (url.pathname === '/repos/example/repo/git/trees' && method === 'POST') {
      if (git.denyWrite) return new Response('{}', { status: 404 })
      git.committed = body.tree.map((entry: { path: string; content?: string }) => ({ path: entry.path, content: entry.content }))
      return Response.json({ sha: 'c'.repeat(40) }, { status: 201 })
    }
    if (url.pathname === '/repos/example/repo/git/commits') return Response.json({ sha: 'd'.repeat(40) }, { status: 201 })
    if (url.pathname === '/repos/example/repo/git/refs' && method === 'POST') { git.branch = body.ref.replace('refs/heads/', ''); return Response.json({ ref: body.ref, object: { sha: body.sha } }, { status: 201 }) }
    if (url.pathname === '/repos/example/repo/pulls' && method === 'POST') { git.pullBody = body.body; return git.pullFails ? new Response('{}', { status: 403 }) : Response.json({ html_url: 'https://github.com/example/repo/pull/5', number: 5 }, { status: 201 }) }
    if (url.pathname.startsWith('/repos/example/repo/git/refs/heads/') && method === 'DELETE') { git.deleted.push(url.pathname); return new Response(null, { status: 204 }) }
    throw new Error(`Unexpected GitHub request: ${method} ${url.pathname}`)
  }
  const events: string[] = []
  let user: { id: string; name: string } | null = null
  const handlers = createPipelineHandlers({
    identity: async () => user, projects: () => projects, store: () => store, origin: () => origin,
    github: { config: () => config, store: () => github, repository: async (_userId, projectId) => projectId === project.id ? { client: new GitHubClient('token', fetchGitHub), repository: { fullName: 'example/repo' }, role: 'admin' } : { response: Response.json({ error: 'no repository' }, { status: 409 }) } },
    events: { submitted: info => events.push(`submitted ${info.number} ${info.groupPath} ${info.userId}`), decided: () => undefined },
  })
  const as = (id: string | null) => { user = id ? { id, name: id[0].toUpperCase() + id.slice(1) } : null }
  const send = (body?: unknown) => new Request(`${origin}/x`, { method: 'POST', headers: { origin }, body: body === undefined ? undefined : JSON.stringify(body) })
  const get = new Request(`${origin}/x`)
  return { projects, store, github, project, files, git, events, handlers, as, send, get }
}

test('a draft keeps what was chosen, is ready once it has an identity, and shows the workflow it would write', async () => {
  const w = setup()
  w.as(null)
  assert.equal((await w.handlers.list(w.get)).status, 401)
  w.as('dave')
  const gallery = await (await w.handlers.templates(w.get)).json()
  assert.deepEqual(gallery.templates.map((item: { id: string; roles: string[] }) => [item.id, item.roles]), [['bicep-stack', ['Owner', 'Contributor']]])
  assert.equal('render' in gallery.templates[0], false)

  const create = (config: object, projectId = w.project.id, templateId = 'bicep-stack') => w.handlers.create(w.send({ projectId, templateId, config }))
  assert.equal((await create(draft, w.project.id, 'nope')).status, 404)
  assert.equal((await create({ ...draft, bicepPath: '../x.bicep' })).status, 400)
  assert.equal((await create({ ...draft, tenantId: ids.tenantId })).status, 400) // the ids are not part of a draft
  w.as('mallory')
  assert.equal((await create(draft)).status, 404)
  w.as('dave')
  const created = await create(draft)
  assert.equal(created.status, 201)
  const made = await created.json()
  assert.deepEqual([made.pipeline.status, made.pipeline.name, made.problems.length > 0], ['draft', 'Platform network', true])

  // Without an identity there is nothing to preview; with one, the workflow appears and the pipeline is ready.
  const id = made.pipeline.id as string
  const update = (body: object) => w.handlers.update(w.send(body), id)
  assert.equal((await update({ azure: { ...ids, clientId: 'x' } })).status, 400)
  const ready = await (await update({ azure: ids })).json()
  assert.deepEqual([ready.pipeline.status, ready.pipeline.azureClientId, ready.problems, ready.preview.path], ['ready', ids.clientId, [], '.github/workflows/cloudblueprint-platform-network.yml'])
  assert.match(ready.preview.content, new RegExp(`client-id: "${ids.clientId}"`))
  const shown = await (await w.handlers.get(w.get, id)).json()
  assert.deepEqual([shown.projectName, shown.canChange, shown.request], ['Platform', true, null])

  // Pipelines belong to the project: the team sees them, but only the maker or an admin changes them.
  w.as('erin')
  assert.equal((await w.handlers.get(w.get, id)).status, 200)
  assert.equal((await update({ config: { ...draft, name: 'Hijacked' } })).status, 403)
  assert.equal((await (await w.handlers.get(w.get, id)).json()).canChange, false)
  w.as('olivia')
  assert.equal((await update({ config: { ...draft, location: 'australiaeast' } })).status, 200)
  assert.equal((await (await w.handlers.list(w.get)).json()).pipelines.length, 1)
  w.as('mallory')
  assert.equal((await w.handlers.get(w.get, id)).status, 404)
  assert.equal((await (await w.handlers.list(w.get)).json()).pipelines.length, 0)
})

test('a pipeline waiting for access becomes ready when the owner approves, and saving it opens a pull request that writes one file', async () => {
  const w = setup()
  w.as('dave')
  const { pipeline } = await (await w.handlers.create(w.send({ projectId: w.project.id, templateId: 'bicep-stack', config: draft }))).json()
  // Not saveable yet: a draft has no identity.
  assert.equal((await w.handlers.pullRequest(w.send({}), pipeline.id)).status, 409)
  const request = w.store.createRequest({ organizationId: 'o', projectId: w.project.id, pipelineId: pipeline.id, requestedBy: 'dave', requestedByName: 'Dave', purpose: 'prod', githubOwner: 'example', githubRepo: 'repo', branch: 'main',
    subject: 'repo:example/repo:ref:refs/heads/main', tenantId: ids.tenantId, subscriptionId: ids.subscriptionId, scopeKind: 'resourceGroup', resourceGroup: 'rg-platform', role: 'Owner', appName: 'cloudblueprint-contoso-repo-prod', justification: 'Deploy the network.' })
  const waiting = await (await w.handlers.get(w.get, pipeline.id)).json()
  assert.deepEqual([waiting.pipeline.status, waiting.request.status, waiting.request.appName], ['waiting-for-access', 'pending', 'cloudblueprint-contoso-repo-prod'])
  assert.equal((await w.handlers.pullRequest(w.send({}), pipeline.id)).status, 409)
  assert.equal((await w.handlers.update(w.send({ config: draft }), pipeline.id)).status, 409)
  w.store.approve(request.id, { id: 'olivia', name: 'Olivia' }, { method: 'manual', clientId: ids.clientId, tenantId: ids.tenantId, subscriptionId: ids.subscriptionId, role: 'Owner' })
  assert.equal((await (await w.handlers.get(w.get, pipeline.id)).json()).pipeline.status, 'ready')

  const saved = await w.handlers.pullRequest(w.send({}), pipeline.id)
  assert.equal(saved.status, 200)
  const body = await saved.json()
  assert.deepEqual([body.pullRequestNumber, body.pipeline.status, body.pipeline.prNumber, body.pipeline.workflowPath], [5, 'pull-request-open', 5, '.github/workflows/cloudblueprint-platform-network.yml'])
  // One file, and only that file, goes to a new branch; the default branch is never written.
  assert.deepEqual(w.git.committed.map(entry => entry.path), ['.github/workflows/cloudblueprint-platform-network.yml'])
  assert.ok(w.git.committed[0].content?.startsWith(generatedMarker))
  assert.match(w.git.branch, /^cloudblueprint\/pipeline-platform-network-\d{14}-[0-9a-f]{4}$/)
  assert.match(w.git.pullBody, /never sign in to Azure/)
  assert.deepEqual(w.events, ['submitted 5 .github/workflows/cloudblueprint-platform-network.yml dave'])
  assert.equal(w.github.getSubmission(w.project.id, 5)?.groupPath, '.github/workflows/cloudblueprint-platform-network.yml')
  assert.equal((await w.handlers.pullRequest(w.send({}), pipeline.id)).status, 409) // already saved
  assert.equal((await w.handlers.remove(w.send(), pipeline.id)).status, 409)

  // The pipeline follows its pull request: merged, or sent back to be saved again.
  w.github.decideSubmission(w.project.id, 5, 'merged', 'olivia', 'Olivia')
  assert.equal((await (await w.handlers.get(w.get, pipeline.id)).json()).pipeline.status, 'merged')
})

test('a file CloudBlueprint did not write is never replaced, one it wrote is updated, and a refused write names the Workflows permission', async () => {
  const w = setup()
  w.as('dave')
  const make = async (name: string) => {
    const created = await (await w.handlers.create(w.send({ projectId: w.project.id, templateId: 'bicep-stack', config: { ...draft, name } }))).json()
    await w.handlers.update(w.send({ azure: ids }), created.pipeline.id)
    return created.pipeline.id as string
  }
  const path = '.github/workflows/cloudblueprint-platform-network.yml'

  w.files.set(path, 'name: hand written\n')
  const first = await make('Platform network')
  const refused = await w.handlers.pullRequest(w.send({}), first)
  assert.deepEqual([refused.status, (await refused.json()).error.includes('not written by CloudBlueprint')], [409, true])
  assert.equal(w.git.committed.length, 0)

  w.files.set(path, `${generatedMarker} (template bicep-stack, version 1).\nname: old\n`)
  assert.equal((await w.handlers.pullRequest(w.send({}), first)).status, 200)
  assert.equal(w.git.committed.length, 1)

  // GitHub refuses to write a workflow without the permission: the message says what to grant.
  const second = await make('Second pipeline')
  w.git.denyWrite = true
  const denied = await w.handlers.pullRequest(w.send({}), second)
  const error = await denied.json()
  assert.deepEqual([denied.status, error.code], [403, 'workflows-permission'])
  assert.match(error.error, /Workflows permission/)
  w.git.denyWrite = false

  // A pull request GitHub will not open leaves nothing behind.
  w.git.pullFails = true
  const failed = await w.handlers.pullRequest(w.send({}), second)
  assert.deepEqual([failed.status, (await failed.json()).code, w.git.deleted.length], [502, 'pull-request-failed', 1])
  assert.equal(w.store.pipeline(second)?.status, 'ready')
  w.git.pullFails = false
  assert.equal((await w.handlers.pullRequest(w.send({}), second)).status, 200)

  // An incomplete pipeline says why.
  const incomplete = await (await w.handlers.create(w.send({ projectId: w.project.id, templateId: 'bicep-stack', config: { name: 'Bare', bicepPath: 'main.bicep' } }))).json()
  await w.handlers.update(w.send({ azure: ids }), incomplete.pipeline.id)
  const noScope = await w.handlers.pullRequest(w.send({}), incomplete.pipeline.id)
  assert.equal(noScope.status, 422)
  assert.ok((await noScope.json()).problems.length > 0)
  w.as('erin')
  assert.equal((await w.handlers.pullRequest(w.send({}), second)).status, 403)
  assert.equal((await w.handlers.pullRequest(w.send({}, ), 'not-an-id')).status, 404)
})
