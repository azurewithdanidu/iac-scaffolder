import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NotificationStore } from '../src/lib/notifications'
import { createOidcRequestHandlers } from '../src/lib/pipelines/requests-api'
import { appNameFor, githubSubject, runbook, scopeOf } from '../src/lib/pipelines/runbook'
import { PipelineStore } from '../src/lib/pipelines/store'
import { ProjectStore } from '../src/lib/project-store'

const origin = 'http://localhost:3000'
const tenantId = '11111111-1111-4111-8111-111111111111'
const subscriptionId = '22222222-2222-4222-8222-222222222222'
const clientId = '33333333-3333-4333-8333-333333333333'

function setup() {
  const projects = new ProjectStore(':memory:')
  const store = new PipelineStore(':memory:')
  const notes = new NotificationStore(':memory:')
  const org = projects.createOrganization('olivia', 'Olivia', 'Contoso Ltd')
  projects.acceptOrganizationInvite('adam', 'Adam', projects.createOrganizationInvite(org.id, 'admin', 'olivia').token)
  projects.acceptOrganizationInvite('oscar', 'Oscar', projects.createOrganizationInvite(org.id, 'owner', 'olivia').token)
  const project = projects.createIn('olivia', org.id, { name: 'Platform', description: '' })!
  projects.acceptInvite('dave', 'Dave', projects.createInvite(project.id, 'developer', 'olivia').token)
  const other = projects.createIn('olivia', org.id, { name: 'Unlinked', description: '' })!
  let user: { id: string; name: string } | null = null
  let azure = false
  const handlers = createOidcRequestHandlers({
    identity: async () => user, projects: () => projects, repositoryOf: id => id === project.id ? 'contoso/infra' : null, store: () => store, notifications: () => notes, origin: () => origin,
    azure: { available: () => azure },
  })
  const send = (body?: unknown, from = origin) => new Request(`${origin}/api/oidc-requests`, { method: 'POST', headers: { origin: from }, body: body === undefined ? undefined : JSON.stringify(body) })
  const as = (id: string | null) => { user = id ? { id, name: id[0].toUpperCase() + id.slice(1) } : null }
  const valid = { projectId: project.id, purpose: 'prod', branch: 'main', tenantId, subscriptionId, scopeKind: 'resourceGroup', resourceGroup: 'rg-prod', role: 'Owner', justification: 'Deploy the platform network from the pipeline.' }
  return { projects, store, notes, handlers, send, as, project, other, valid, setAzure: (value: boolean) => { azure = value } }
}

test('a developer asks, the owners are told, and the owner answers on the same request', async () => {
  const w = setup()
  w.as('dave')
  assert.equal((await w.handlers.create(w.send(w.valid, 'https://evil.example'))).status, 403)
  for (const change of [{ role: 'Reader' }, { scopeKind: 'resourceGroup', resourceGroup: undefined }, { justification: 'short' }, { purpose: 'Has Spaces' }, { tenantId: 'nope' }, { extra: 1 }, { branch: 'a..b' }]) {
    assert.equal((await w.handlers.create(w.send({ ...w.valid, ...change }))).status, 400, JSON.stringify(change))
  }
  w.as('olivia')
  assert.equal((await w.handlers.create(w.send({ ...w.valid, projectId: w.other.id }))).status, 409) // no repository linked
  w.as('dave')
  assert.equal((await w.handlers.create(w.send({ ...w.valid, projectId: w.other.id }))).status, 404) // not their project
  w.as('mallory')
  assert.equal((await w.handlers.create(w.send(w.valid))).status, 404)
  w.as('dave')
  const created = await w.handlers.create(w.send(w.valid))
  assert.equal(created.status, 201)
  const made = await created.json()
  assert.deepEqual([made.request.status, made.request.githubOwner, made.request.githubRepo, made.request.subject, made.request.appName, made.scope, made.canDecide, made.runbook], [
    'pending', 'contoso', 'infra', 'repo:contoso/infra:ref:refs/heads/main', 'cloudblueprint-contoso-ltd-infra-prod', `/subscriptions/${subscriptionId}/resourceGroups/rg-prod`, false, undefined,
  ])
  // Owners are told (both of them, not the admin and not the requester).
  assert.deepEqual(['olivia', 'oscar', 'adam', 'dave'].map(id => w.notes.unreadCount(id)), [1, 1, 0, 0])
  assert.match(w.notes.list('olivia')[0].title, /Dave asked for Azure access/)
  assert.equal(w.notes.list('olivia')[0].link, `/pipelines/requests/${made.request.id}`)

  // Who can see it: the requester and the owners. An admin who is not an owner, and an outsider, cannot.
  const id = made.request.id as string
  const get = (who: string) => { w.as(who); return w.handlers.get(new Request(`${origin}/x`), id) }
  assert.equal((await get('dave')).status, 200)
  assert.equal((await get('olivia')).status, 200)
  assert.equal((await get('adam')).status, 404)
  assert.equal((await get('mallory')).status, 404)
  const asOwner = await (await get('oscar')).json()
  assert.deepEqual([asOwner.canDecide, asOwner.azureSignIn, asOwner.runbook.steps.length], [true, false, 5])
  w.setAzure(true)
  assert.equal((await (await get('oscar')).json()).azureSignIn, true)
  assert.equal((await (await get('dave')).json()).azureSignIn, false)

  // Only an owner decides, and only with the tenant and subscription that were asked for.
  const approve = (who: string, body: unknown) => { w.as(who); return w.handlers.approve(w.send(body), id) }
  assert.equal((await approve('dave', { clientId, tenantId, subscriptionId })).status, 403)
  assert.equal((await approve('adam', { clientId, tenantId, subscriptionId })).status, 404)
  assert.equal((await approve('oscar', { clientId: 'x', tenantId, subscriptionId })).status, 400)
  assert.equal((await approve('oscar', { clientId, tenantId: '99999999-9999-4999-8999-999999999999', subscriptionId })).status, 400)
  assert.equal(w.store.request(id)?.status, 'pending')
  const approved = await approve('oscar', { clientId, tenantId, subscriptionId, note: 'Created with the runbook' })
  assert.equal(approved.status, 200)
  const decided = (await approved.json()).request
  assert.deepEqual([decided.status, decided.clientId, decided.grantedTenantId, decided.grantedSubscriptionId, decided.grantedRole, decided.method, decided.decidedByName], ['approved', clientId, tenantId, subscriptionId, 'Owner', 'manual', 'Oscar'])
  // The requester is told, and sees the same details.
  assert.match(w.notes.list('dave')[0].title, /was approved/)
  assert.equal((await (await get('dave')).json()).request.clientId, clientId)
  assert.equal((await approve('oscar', { clientId, tenantId, subscriptionId })).status, 409)
})

test('an owner can approve their own request, a rejection needs a reason, and only the requester cancels', async () => {
  const w = setup()
  w.as('olivia')
  const mine = await (await w.handlers.create(w.send(w.valid))).json()
  // Self-approval is allowed. The requester is not told about their own decision.
  const own = await w.handlers.approve(w.send({ clientId, tenantId, subscriptionId }), mine.request.id)
  assert.equal(own.status, 200)
  assert.equal(w.notes.unreadCount('olivia'), 0)

  w.as('dave')
  const second = await (await w.handlers.create(w.send({ ...w.valid, purpose: 'dev' }))).json()
  const id = second.request.id as string
  w.as('oscar')
  assert.equal((await w.handlers.reject(w.send({}), id)).status, 400)
  w.as('olivia')
  const rejected = await w.handlers.reject(w.send({ note: 'Use the dev subscription instead' }), id)
  assert.equal(rejected.status, 200)
  assert.deepEqual([w.store.request(id)?.status, w.store.request(id)?.decisionNote], ['rejected', 'Use the dev subscription instead'])
  assert.match(w.notes.list('dave')[0].title, /rejected: Use the dev subscription instead/)

  w.as('dave')
  const third = await (await w.handlers.create(w.send({ ...w.valid, purpose: 'test' }))).json()
  w.as('olivia')
  assert.equal((await w.handlers.cancel(w.send({}), third.request.id)).status, 404) // an owner is not the requester
  w.as('dave')
  assert.equal((await w.handlers.cancel(w.send({}), third.request.id)).status, 200)
  assert.equal((await w.handlers.cancel(w.send({}), third.request.id)).status, 409)
  assert.equal(w.store.request(third.request.id)?.status, 'cancelled')

  // Revoking an approval: owners only, with a reason, and the requester is told.
  w.as('dave')
  assert.equal((await w.handlers.revoke(w.send({ note: 'x' }), mine.request.id)).status, 404) // not visible to dave
  w.as('oscar')
  assert.equal((await w.handlers.revoke(w.send({ note: 'Left the team' }), mine.request.id)).status, 200)
  assert.equal(w.store.request(mine.request.id)?.status, 'revoked')
  assert.equal((await w.handlers.revoke(w.send({ note: 'again' }), mine.request.id)).status, 409)
})

test('the lists show a person their own requests and an owner the requests to review, and a person can make several apps for one repository', async () => {
  const w = setup()
  w.as('dave')
  await w.handlers.create(w.send(w.valid))
  await w.handlers.create(w.send({ ...w.valid, purpose: 'dev', subscriptionId: '44444444-4444-4444-8444-444444444444' }))
  const list = (who: string | null) => { w.as(who); return w.handlers.list(new Request(`${origin}/x`)) }
  assert.equal((await list(null)).status, 401)
  const mine = await (await list('dave')).json()
  assert.deepEqual([mine.mine.length, mine.review.length, mine.isOwner, mine.pending], [2, 0, false, 0])
  const names = mine.mine.map((item: { appName: string }) => item.appName).sort()
  assert.deepEqual(names, ['cloudblueprint-contoso-ltd-infra-dev', 'cloudblueprint-contoso-ltd-infra-prod'])
  const owner = await (await list('oscar')).json()
  assert.deepEqual([owner.mine.length, owner.review.length, owner.isOwner, owner.pending], [0, 2, true, 2])
  assert.deepEqual([(await (await list('adam')).json()).review.length, (await (await list('adam')).json()).isOwner], [0, false])
})

test('the runbook has the exact values the owner needs, and the names are safe', () => {
  assert.equal(githubSubject('contoso', 'infra', 'main'), 'repo:contoso/infra:ref:refs/heads/main')
  assert.equal(appNameFor('Contoso, Ltd.', 'Infra.Repo', 'Prod Network'), 'cloudblueprint-contoso-ltd-infra-repo-prod-network')
  assert.equal(appNameFor('***', '***', '***'), 'cloudblueprint-org-repo-access')
  const w = setup()
  const request = w.store.createRequest({ organizationId: 'o', projectId: 'p', requestedBy: 'dave', requestedByName: 'Dave', purpose: 'prod', githubOwner: 'contoso', githubRepo: 'infra', branch: 'main',
    subject: githubSubject('contoso', 'infra', 'main'), tenantId, subscriptionId, scopeKind: 'subscription', role: 'Contributor', appName: 'cloudblueprint-contoso-infra-prod', justification: 'Deploy the platform network.' })
  assert.equal(scopeOf(request), `/subscriptions/${subscriptionId}`)
  const book = runbook(request)
  assert.deepEqual(book.credential, { name: 'github-contoso-infra-main', issuer: 'https://token.actions.githubusercontent.com', subject: 'repo:contoso/infra:ref:refs/heads/main', audiences: ['api://AzureADTokenExchange'] })
  assert.match(book.script, /az login --tenant 11111111-1111-4111-8111-111111111111/)
  assert.match(book.script, /az ad app create --display-name "cloudblueprint-contoso-infra-prod"/)
  assert.match(book.script, /--role "Contributor" --scope "\/subscriptions\/22222222-2222-4222-8222-222222222222"/)
  assert.match(book.script, /"subject":"repo:contoso\/infra:ref:refs\/heads\/main"/)
  assert.equal(book.steps.length, 5)
})
