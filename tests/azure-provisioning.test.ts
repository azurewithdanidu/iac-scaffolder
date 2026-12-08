import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encode } from 'next-auth/jwt'
import { authorizeUrl, getProvisioningConfig, newChallenge, provision, ProvisioningError, redeemSignIn, roleAssignmentId, signState, verifyState } from '../src/lib/azure/provisioning'
import { createProvisioningHandlers } from '../src/lib/azure/provisioning-api'
import { NotificationStore } from '../src/lib/notifications'
import { PipelineStore, type NewRequest } from '../src/lib/pipelines/store'

const origin = 'http://localhost:3000'
const tenantId = '11111111-1111-4111-8111-111111111111'
const subscriptionId = '22222222-2222-4222-8222-222222222222'
const config = { clientId: '99999999-9999-4999-8999-999999999999', clientSecret: 'secret-value', redirectUri: `${origin}/api/azure-provisioning/callback`, stateSecret: 'state-secret-state-secret-state-secret-1234' }
const jwt = (claims: object) => `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`
const newRequest = (extra: Partial<NewRequest> = {}): NewRequest => ({
  organizationId: 'org', projectId: 'project', requestedBy: 'dave', requestedByName: 'Dave', purpose: 'prod', githubOwner: 'contoso', githubRepo: 'infra', branch: 'main', subject: 'repo:contoso/infra:ref:refs/heads/main',
  tenantId, subscriptionId, scopeKind: 'resourceGroup', resourceGroup: 'rg-prod', role: 'Owner', appName: 'cloudblueprint-contoso-infra-prod', justification: 'Deploy the platform network.', ...extra,
})

// A small Microsoft: it remembers what was created, so a second attempt sees the first one's work.
function microsoft(options: { tenant?: string; entraDenied?: boolean; armDenied?: boolean; principalDelays?: number; exists?: boolean } = {}) {
  const state = { app: null as null | { id: string; appId: string }, principal: null as null | string, credential: null as null | Record<string, unknown>, assignments: new Map<string, unknown>(), delays: options.principalDelays ?? 0, armDenied: options.armDenied ?? false }
  const calls: string[] = []
  const bodies: Record<string, unknown[]> = {}
  const call: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const text = typeof init?.body === 'string' ? init.body : init?.body ? init.body.toString() : ''
    const key = `${method} ${url.host}${decodeURIComponent(url.pathname)}`
    calls.push(key)
    ;(bodies[key] ??= []).push(text)
    if (url.host === 'login.microsoftonline.com') {
      const form = new URLSearchParams(text)
      if (form.get('code') === 'bad') return Response.json({ error: 'invalid_grant', error_description: 'AADSTS65001: The user or administrator has not consented' }, { status: 400 })
      return form.get('grant_type') === 'authorization_code'
        ? Response.json({ access_token: jwt({ tid: options.tenant ?? tenantId }), refresh_token: 'refresh' })
        : Response.json({ access_token: jwt({ tid: options.tenant ?? tenantId, aud: 'arm' }) })
    }
    if (url.host === 'graph.microsoft.com') {
      if (options.entraDenied) return Response.json({ error: { message: 'Insufficient privileges' } }, { status: 403 })
      if (method === 'PATCH' && url.pathname.includes('/applications(uniqueName=')) { state.app ??= { id: 'object-id-1', appId: 'client-id-1' }; return Response.json({}, { status: state.app ? 201 : 204 }) }
      if (method === 'GET' && url.pathname.includes('/applications(uniqueName=')) return Response.json(state.app)
      if (method === 'GET' && url.pathname.includes('/servicePrincipals(appId=')) return state.principal ? Response.json({ id: state.principal }) : Response.json({ error: { message: 'not found' } }, { status: 404 })
      if (method === 'POST' && url.pathname.endsWith('/servicePrincipals')) { state.principal = 'principal-id-1'; return Response.json({ id: state.principal }, { status: 201 }) }
      if (method === 'PATCH' && url.pathname.includes('/federatedIdentityCredentials(')) { state.credential = JSON.parse(text); return Response.json({}, { status: 201 }) }
    }
    if (url.host === 'management.azure.com' && method === 'PUT' && url.pathname.includes('/roleAssignments/')) {
      if (state.armDenied) return Response.json({ error: { code: 'AuthorizationFailed', message: 'denied' } }, { status: 403 })
      if (state.delays > 0) { state.delays--; return Response.json({ error: { code: 'PrincipalNotFound', message: 'not replicated yet' } }, { status: 400 }) }
      const id = url.pathname.split('/').pop() as string
      if (options.exists || state.assignments.has(id)) return Response.json({ error: { code: 'RoleAssignmentExists' } }, { status: 409 })
      state.assignments.set(id, JSON.parse(text))
      return Response.json({}, { status: 201 })
    }
    throw new Error(`Unexpected request: ${key}`)
  }
  return { call, calls, bodies, state }
}

test('the identity is created step by step, a late service principal is waited for, and a second attempt finds the first one\'s work', async () => {
  const store = new PipelineStore(':memory:')
  const request = store.createRequest(newRequest())
  const ms = microsoft({ principalDelays: 2 })
  const sleeps: number[] = []
  const granted = await provision(request, { graph: 'graph-token', arm: 'arm-token' }, { fetch: ms.call, sleep: async time => { sleeps.push(time) } })
  assert.deepEqual([granted.method, granted.clientId, granted.tenantId, granted.subscriptionId, granted.role, granted.applicationObjectId, granted.servicePrincipalObjectId], ['azure', 'client-id-1', tenantId, subscriptionId, 'Owner', 'object-id-1', 'principal-id-1'])
  assert.equal(granted.steps?.length, 4)
  assert.deepEqual(sleeps, [5000, 5000])

  const uniqueName = `cb-${request.id.replace(/-/g, '')}`
  const app = ms.bodies[`PATCH graph.microsoft.com/v1.0/applications(uniqueName='${uniqueName}')`][0] as string
  assert.deepEqual([JSON.parse(app).displayName, JSON.parse(app).signInAudience], ['cloudblueprint-contoso-infra-prod', 'AzureADMyOrg'])
  assert.deepEqual(ms.state.credential, { issuer: 'https://token.actions.githubusercontent.com', subject: 'repo:contoso/infra:ref:refs/heads/main', audiences: ['api://AzureADTokenExchange'], description: 'GitHub Actions for contoso/infra on main' })
  const [assignment] = Array.from(ms.state.assignments.entries()) as Array<[string, { properties: Record<string, string> }]>
  assert.equal(assignment[0], granted.roleAssignmentId)
  assert.deepEqual(assignment[1].properties, { roleDefinitionId: `/subscriptions/${subscriptionId}/providers/Microsoft.Authorization/roleDefinitions/8e3af657-a8ff-443c-a75c-2fe8c4bcb635`, principalId: 'principal-id-1', principalType: 'ServicePrincipal' })
  assert.ok(ms.calls.some(entry => entry.startsWith(`PUT management.azure.com/subscriptions/${subscriptionId}/resourceGroups/rg-prod/providers/Microsoft.Authorization/roleAssignments/`)))

  // Asking again, as after a failure part way, creates nothing new and reports the same identity.
  const again = await provision(request, { graph: 'graph-token', arm: 'arm-token' }, { fetch: ms.call, sleep: async () => undefined })
  assert.deepEqual([again.clientId, again.roleAssignmentId, ms.state.assignments.size], [granted.clientId, granted.roleAssignmentId, 1])
  assert.equal(ms.calls.filter(entry => entry === 'POST graph.microsoft.com/v1.0/servicePrincipals').length, 1)
  assert.equal(roleAssignmentId('/s', 'p', '/r'), roleAssignmentId('/s', 'p', '/r'))
  assert.notEqual(roleAssignmentId('/s', 'p', '/r'), roleAssignmentId('/s', 'q', '/r'))
  assert.match(roleAssignmentId('/s', 'p', '/r'), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  // A role that already exists is success.
  const exists = await provision(request, { graph: 'g', arm: 'a' }, { fetch: microsoft({ exists: true }).call, sleep: async () => undefined })
  assert.equal(exists.clientId, 'client-id-1')
})

test('each refusal says what the owner needs, and keeps what was already created in the steps', async () => {
  const request = new PipelineStore(':memory:').createRequest(newRequest({ scopeKind: 'subscription', resourceGroup: null, role: 'Contributor' }))
  const run = (options: Parameters<typeof microsoft>[0]) => provision(request, { graph: 'g', arm: 'a' }, { fetch: microsoft(options).call, sleep: async () => undefined })
  await assert.rejects(run({ entraDenied: true }), (error: unknown) => error instanceof ProvisioningError && error.code === 'entra-role' && /Application Administrator/.test(error.message) && error.steps.length === 0)
  await assert.rejects(run({ armDenied: true }), (error: unknown) => error instanceof ProvisioningError && error.code === 'azure-role' && error.message.includes(`/subscriptions/${subscriptionId}`) && error.message.includes('Contributor') && error.steps.length === 3)
  await assert.rejects(run({ principalDelays: 99 }), (error: unknown) => error instanceof ProvisioningError && /Assigning the role failed \(400/.test(error.message))
})

test('the sign-in is bound to the request, the person and the browser, and expires', () => {
  const state = { requestId: 'r1', userId: 'olivia', nonce: 'n1', expires: Date.now() + 1000 }
  const token = signState(state, config.stateSecret)
  assert.deepEqual(verifyState(token, config.stateSecret), state)
  assert.equal(verifyState(token, 'another-secret-another-secret-another-0'), null)
  assert.equal(verifyState(token.replace(/.$/, c => c === 'A' ? 'B' : 'A'), config.stateSecret), null)
  assert.equal(verifyState(`${token.split('.')[0]}x.${token.split('.')[1]}`, config.stateSecret), null)
  assert.equal(verifyState('nonsense', config.stateSecret), null)
  assert.equal(verifyState(`${token}.extra`, config.stateSecret), null)
  assert.equal(verifyState(token, config.stateSecret, Date.now() + 5000), null)
  const { verifier, challenge, nonce } = newChallenge()
  assert.deepEqual([verifier.length >= 43, challenge.length, nonce.length > 10], [true, 43, true])
  const url = new URL(authorizeUrl(config, tenantId, token, challenge))
  assert.equal(url.pathname, `/${tenantId}/oauth2/v2.0/authorize`)
  assert.deepEqual([url.searchParams.get('client_id'), url.searchParams.get('code_challenge_method'), url.searchParams.get('redirect_uri'), url.searchParams.get('scope')?.includes('Application.ReadWrite.All')], [config.clientId, 'S256', config.redirectUri, true])
  assert.equal(getProvisioningConfig({ NEXTAUTH_URL: origin, NEXTAUTH_SECRET: config.stateSecret }), null)
  assert.deepEqual(getProvisioningConfig({ AZURE_PROVISIONING_CLIENT_ID: config.clientId, AZURE_PROVISIONING_CLIENT_SECRET: 'x', NEXTAUTH_URL: `${origin}/`, NEXTAUTH_SECRET: config.stateSecret })?.redirectUri, config.redirectUri)
})

test('Azure sign-in and identity creation are separate, scoped to the owner and request', async () => {
  const store = new PipelineStore(':memory:')
  const notes = new NotificationStore(':memory:')
  const pipeline = store.createPipeline({ projectId: 'project', name: 'Network', templateId: 'bicep-stack', templateVersion: 1, config: {}, createdBy: 'dave', createdByName: 'Dave' })
  const request = store.createRequest(newRequest({ pipelineId: pipeline.id }))
  const roles: Record<string, 'owner' | 'admin' | 'member'> = { olivia: 'owner', oscar: 'owner', adam: 'admin' }
  let user: { id: string; name: string } | null = { id: 'olivia', name: 'Olivia' }
  let ms = microsoft()
  let configured: typeof config | null = config
  const handlers = createProvisioningHandlers({
    identity: async () => user, config: () => configured, store: () => store, organizationRole: (userId, organizationId) => organizationId === 'org' ? roles[userId] ?? null : null,
    notifications: () => notes, origin: () => origin, fetch: (input, init) => ms.call(input, init), sleep: async () => undefined,
  })
  const startFor = (id: string) => handlers.start(new Request(`${origin}/x`), id)

  // Starting: owners only, while pending, and only when it is set up.
  configured = null
  assert.equal((await startFor(request.id)).status, 503)
  configured = config
  user = { id: 'adam', name: 'Adam' }
  assert.equal((await startFor(request.id)).status, 404)
  user = null
  assert.equal((await startFor(request.id)).status, 401)
  user = { id: 'olivia', name: 'Olivia' }
  assert.equal((await startFor('missing')).status, 404)
  const started = await startFor(request.id)
  assert.equal(started.status, 302)
  const location = new URL(started.headers.get('location') as string)
  assert.equal(location.pathname, `/${tenantId}/oauth2/v2.0/authorize`)
  const state = location.searchParams.get('state') as string
  const cookie = started.headers.get('set-cookie') as string
  assert.match(cookie, /cb-azure-provisioning=/)
  assert.match(cookie, /HttpOnly/i)
  assert.match(cookie, /SameSite=lax/i)
  assert.match(cookie, /Path=\/api\/azure-provisioning/)
  const cookieHeader = cookie.split(';')[0]
  const callback = (query: Record<string, string>, headers: Record<string, string> = { cookie: cookieHeader }) => handlers.callback(new Request(`${origin}/api/azure-provisioning/callback?${new URLSearchParams(query)}`, { headers }))
  const where = (response: Response) => new URL(response.headers.get('location') as string).pathname + new URL(response.headers.get('location') as string).search

  // Things that must not reach Azure: no cookie, a state from someone else, another person, an owner who is no longer one.
  assert.equal(where(await callback({ code: 'c', state }, {})), '/pipelines')
  assert.equal(where(await callback({ code: 'c', state: `${state}x` })), '/pipelines')
  user = { id: 'oscar', name: 'Oscar' }
  assert.equal(where(await callback({ code: 'c', state })), '/pipelines')
  user = { id: 'olivia', name: 'Olivia' }
  roles.olivia = 'admin'
  assert.equal(where(await callback({ code: 'c', state })), '/pipelines')
  roles.olivia = 'owner'
  assert.equal(ms.calls.length, 0)
  assert.equal(store.request(request.id)?.status, 'pending')

  // Wrong tenant and refused consent leave the request pending.
  ms = microsoft({ tenant: '88888888-8888-4888-8888-888888888888' })
  assert.equal(where(await callback({ code: 'c', state })), `/pipelines/requests/${request.id}?azure=failed`)
  assert.match(store.request(request.id)?.lastError ?? '', /different tenant/)
  assert.equal(ms.calls.some(entry => entry.includes('graph.microsoft.com')), false)
  assert.equal(where(await callback({ code: 'bad', state })), `/pipelines/requests/${request.id}?azure=failed`)
  assert.match(store.request(request.id)?.lastError ?? '', /tenant administrator must consent/)
  assert.equal(where(await callback({ error: 'access_denied', state })), `/pipelines/requests/${request.id}?azure=failed`)
  ms = microsoft({ armDenied: true })
  const ready = await callback({ code: 'c', state })
  assert.equal(where(ready), `/pipelines/requests/${request.id}?azure=ready`)
  assert.equal(ms.calls.some(entry => entry.includes('graph.microsoft.com') || entry.includes('management.azure.com')), false)
  assert.equal(store.request(request.id)?.status, 'pending')
  const sessionCookie = (ready.headers.get('set-cookie') as string).match(/cb-azure-provisioning-session=[^;]+/)?.[0]
  assert.ok(sessionCookie)
  assert.match(ready.headers.get('set-cookie') as string, /cb-azure-provisioning-session=[^;]+; Path=\/api\/azure-provisioning;[^]*Max-Age=300; HttpOnly; SameSite=strict/i)
  assert.doesNotMatch(sessionCookie, /refresh/)
  const sessionUrl = `${origin}/api/azure-provisioning/session?requestId=${request.id}`
  const status = (cookie = sessionCookie) => handlers.session(new Request(sessionUrl, { headers: { cookie } }))
  const create = (cookie = sessionCookie, requestOrigin = origin) => handlers.create(new Request(sessionUrl, { method: 'POST', headers: { cookie, origin: requestOrigin } }))
  assert.ok((await (await status()).json()).expires > Date.now())
  assert.equal((await create(sessionCookie, 'https://other.example')).status, 403)
  assert.equal((await create(`${sessionCookie}x`)).status, 401)
  const expired = await encode({ secret: config.stateSecret, maxAge: -60, token: { userId: 'olivia', requestId: request.id, refreshToken: 'refresh' } })
  assert.equal((await create(`cb-azure-provisioning-session=${expired}`)).status, 401)
  const another = store.createRequest(newRequest({ purpose: 'dev' }))
  const anotherUrl = `${origin}/api/azure-provisioning/session?requestId=${another.id}`
  assert.equal((await (await handlers.session(new Request(anotherUrl, { headers: { cookie: sessionCookie } }))).json()).expires, null)
  assert.equal((await handlers.create(new Request(anotherUrl, { method: 'POST', headers: { cookie: sessionCookie, origin } }))).status, 401)
  user = { id: 'oscar', name: 'Oscar' }
  assert.equal((await create()).status, 401)
  user = { id: 'olivia', name: 'Olivia' }
  roles.olivia = 'admin'
  assert.equal((await create()).status, 404)
  roles.olivia = 'owner'
  assert.equal(ms.calls.some(entry => entry.includes('graph.microsoft.com')), false)

  // A provisioning failure is recorded and the short-lived session is cleared.
  const failed = await create()
  assert.equal(failed.status, 400)
  assert.match(failed.headers.get('set-cookie') as string, /cb-azure-provisioning-session=;/)
  assert.match(store.request(request.id)?.lastError ?? '', /Azure refused to assign Owner/)
  assert.equal(store.request(request.id)?.steps.length, 3)
  assert.equal(store.request(request.id)?.status, 'pending')

  // Sign in again, then explicitly create the identity.
  ms = microsoft()
  ms.state.app = { id: 'object-id-1', appId: 'client-id-1' }
  const retry = await callback({ code: 'c', state })
  const retryCookie = (retry.headers.get('set-cookie') as string).match(/cb-azure-provisioning-session=[^;]+/)?.[0]
  assert.ok(retryCookie)
  const done = await create(retryCookie)
  assert.equal(done.status, 200)
  assert.match(done.headers.get('set-cookie') as string, /cb-azure-provisioning-session=;/)
  const approved = store.request(request.id)
  assert.deepEqual([approved?.status, approved?.method, approved?.clientId, approved?.decidedByName, approved?.lastError, approved?.steps.length], ['approved', 'azure', 'client-id-1', 'Olivia', null, 4])
  assert.deepEqual([store.pipeline(pipeline.id)?.status, store.pipeline(pipeline.id)?.azureClientId], ['ready', 'client-id-1'])
  assert.match(notes.list('dave')[0].title, /was approved/)
  // The link cannot be used again.
  assert.equal((await create(retryCookie)).status, 409)
})
