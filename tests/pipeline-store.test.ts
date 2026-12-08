import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NotificationStore } from '../src/lib/notifications'
import { PipelineStore, type NewRequest } from '../src/lib/pipelines/store'

const request = (extra: Partial<NewRequest> = {}): NewRequest => ({
  organizationId: 'org', projectId: 'project', requestedBy: 'dave', requestedByName: 'Dave', purpose: 'prod', githubOwner: 'contoso', githubRepo: 'infra', branch: 'main',
  subject: 'repo:contoso/infra:ref:refs/heads/main', tenantId: '11111111-1111-4111-8111-111111111111', subscriptionId: '22222222-2222-4222-8222-222222222222', scopeKind: 'resourceGroup',
  resourceGroup: 'rg-prod', role: 'Owner', appName: 'cloudblueprint-contoso-infra-prod', justification: 'Deploy the platform network', ...extra,
})
const granted = { method: 'manual' as const, clientId: '33333333-3333-4333-8333-333333333333', tenantId: '11111111-1111-4111-8111-111111111111', subscriptionId: '22222222-2222-4222-8222-222222222222', role: 'Owner', note: 'Created by hand' }
const draft = (store: PipelineStore) => store.createPipeline({ projectId: 'project', name: 'Network', templateId: 'bicep-stack', templateVersion: 1, config: { a: 1 }, createdBy: 'dave', createdByName: 'Dave' })

test('a request moves from pending to one outcome, and its pipeline follows', () => {
  const store = new PipelineStore(':memory:')
  const pipeline = draft(store)
  assert.equal(pipeline.status, 'draft')
  const created = store.createRequest(request({ pipelineId: pipeline.id }))
  assert.deepEqual([created.status, created.role, store.pipeline(pipeline.id)?.status, store.pipeline(pipeline.id)?.oidcRequestId], ['pending', 'Owner', 'waiting-for-access', created.id])
  assert.equal(store.pendingCount(['org']), 1)
  assert.equal(store.pendingCount(['other']), 0)

  // Approving returns the identity on the same request and hands it to the waiting pipeline.
  const approved = store.approve(created.id, { id: 'olivia', name: 'Olivia' }, granted)
  assert.ok(typeof approved === 'object')
  if (typeof approved === 'string') return
  assert.deepEqual([approved.status, approved.clientId, approved.decidedByName, approved.method, approved.decisionNote], ['approved', granted.clientId, 'Olivia', 'manual', 'Created by hand'])
  const ready = store.pipeline(pipeline.id)
  assert.deepEqual([ready?.status, ready?.azureClientId, ready?.azureTenantId, ready?.azureSubscriptionId], ['ready', granted.clientId, granted.tenantId, granted.subscriptionId])
  assert.equal(store.pendingCount(['org']), 0)

  // One outcome only: nothing else applies to a decided request.
  assert.equal(store.approve(created.id, { id: 'olivia', name: 'Olivia' }, granted), 'not-pending')
  assert.equal(store.reject(created.id, { id: 'olivia', name: 'Olivia' }, 'no'), 'not-pending')
  assert.equal(store.cancel(created.id, 'dave'), 'not-pending')
  assert.equal(store.approve('missing', { id: 'o', name: 'O' }, granted), 'missing')

  // Revoking withdraws the identity from the pipeline, which goes back to a draft.
  assert.equal(store.revoke('nope', { id: 'olivia', name: 'Olivia' }, 'x'), 'missing')
  const revoked = store.revoke(created.id, { id: 'olivia', name: 'Olivia' }, 'Left the team')
  assert.ok(typeof revoked === 'object' && revoked.status === 'revoked')
  assert.deepEqual([store.pipeline(pipeline.id)?.status, store.pipeline(pipeline.id)?.azureClientId], ['draft', null])
  assert.equal(store.revoke(created.id, { id: 'olivia', name: 'Olivia' }, 'again'), 'not-approved')
})

test('only the requester cancels, a rejection needs no identity, and a failed attempt keeps the request pending', () => {
  const store = new PipelineStore(':memory:')
  const pipeline = draft(store)
  const first = store.createRequest(request({ pipelineId: pipeline.id }))
  assert.equal(store.cancel(first.id, 'mallory'), 'not-requester')
  assert.equal(store.request(first.id)?.status, 'pending')
  store.recordError(first.id, 'You need the Application Administrator role.', ['Created the app registration'])
  assert.deepEqual([store.request(first.id)?.status, store.request(first.id)?.lastError, store.request(first.id)?.steps], ['pending', 'You need the Application Administrator role.', ['Created the app registration']])
  const cancelled = store.cancel(first.id, 'dave')
  assert.ok(typeof cancelled === 'object' && cancelled.status === 'cancelled')
  assert.equal(store.pipeline(pipeline.id)?.status, 'draft')

  const second = store.createRequest(request({ pipelineId: pipeline.id, purpose: 'dev' }))
  const rejected = store.reject(second.id, { id: 'olivia', name: 'Olivia' }, 'Use the dev subscription')
  assert.ok(typeof rejected === 'object' && rejected.status === 'rejected' && rejected.decisionNote === 'Use the dev subscription' && rejected.clientId === null)
  // A request can exist without a pipeline, and the lists see it.
  store.createRequest(request({ requestedBy: 'erin', requestedByName: 'Erin' }))
  assert.deepEqual(store.requestsBy('dave').map(item => item.status).sort(), ['cancelled', 'rejected'])
  assert.deepEqual(store.requestsOf(['org'], ['pending']).map(item => item.requestedBy), ['erin'])
  assert.equal(store.requestsOf(['org']).length, 3)
  assert.deepEqual(store.pipelinesOf(['project']).map(item => item.name), ['Network'])
  assert.deepEqual(store.pipelinesOf([]), [])
  // Only a draft can be deleted.
  assert.equal(store.deletePipeline(pipeline.id), true)
  const kept = draft(store)
  store.updatePipeline(kept.id, { status: 'pull-request-open', prNumber: 7 })
  assert.equal(store.deletePipeline(kept.id), false)
  assert.equal(store.pipeline(kept.id)?.prNumber, 7)
})

test('notifications reach each person once, never the person who acted, and the bell counts what is unread', () => {
  const store = new NotificationStore(':memory:')
  const note = { kind: 'oidc-request', title: 'Dave asked for access', body: 'Subscription 2222', link: '/pipelines/requests/1' }
  assert.equal(store.notify(['olivia', 'olivia', 'dave', 'erin'], note, 'dave'), 2)
  assert.deepEqual([store.unreadCount('olivia'), store.unreadCount('erin'), store.unreadCount('dave')], [1, 1, 0])
  const [first] = store.list('olivia')
  assert.deepEqual([first.title, first.link, first.readAt], ['Dave asked for access', '/pipelines/requests/1', null])
  // Reading is per person: someone else's id does nothing.
  assert.equal(store.markRead('erin', [first.id]), 0)
  assert.equal(store.markRead('olivia', [first.id]), 1)
  assert.equal(store.markRead('olivia', [first.id]), 0)
  assert.deepEqual([store.unreadCount('olivia'), store.unreadCount('erin')], [0, 1])
  store.notify(['olivia'], note)
  store.notify(['olivia'], note)
  assert.equal(store.markRead('olivia'), 2)
  assert.equal(store.list('olivia', 2).length, 2)
})

test('notifications with the same timestamp retain and list the newest 200 in insertion order', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) })
  const store = new NotificationStore(':memory:')
  const note = { kind: 'oidc-request', title: '', body: 'b', link: '/a' }
  for (let index = 0; index < 205; index++) store.notify(['frank'], { ...note, title: `n${index}` })
  assert.deepEqual(store.list('frank', 500).map(item => item.title), Array.from({ length: 200 }, (_, index) => `n${204 - index}`))
})
