import { NextResponse } from 'next/server'
import { decode, encode } from 'next-auth/jwt'
import type { NotificationStore } from '../notifications'
import type { OidcRequest, PipelineStore } from '../pipelines/store'
import type { OrganizationRole } from '../project-store'
import { authorizeUrl, newChallenge, provision, ProvisioningError, redeemSignIn, refreshSignIn, signState, stateExpiry, verifyState, type ProvisioningConfig } from './provisioning'

const cookieName = 'cb-azure-provisioning'
const sessionCookieName = 'cb-azure-provisioning-session'
const cookiePath = '/api/azure-provisioning'
const sessionSeconds = 300
const noStore = { 'Cache-Control': 'no-store' }

export function createProvisioningHandlers(dependencies: {
  identity: () => Promise<{ id: string; name?: string | null } | null>
  config: () => ProvisioningConfig | null
  store: () => Pick<PipelineStore, 'request' | 'approve' | 'recordError'>
  organizationRole: (userId: string, organizationId: string) => OrganizationRole | null
  notifications: () => Pick<NotificationStore, 'notify'>
  origin: () => string | undefined
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
}) {
  const page = (id: string, outcome: 'ready' | 'done' | 'failed') => `/pipelines/requests/${id}?azure=${outcome}`
  const json = (error: string, status: number) => NextResponse.json({ error }, { status, headers: noStore })
  const redirect = (path: string, clear = true) => {
    const response = NextResponse.redirect(new URL(path, dependencies.origin() ?? 'http://localhost:3000'), 302)
    if (clear) response.cookies.set(cookieName, '', { path: cookiePath, maxAge: 0 })
    return response
  }
  const cookieOf = (request: Request): { nonce: string; verifier: string } | null => {
    const raw = (request.headers.get('cookie') ?? '').split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`))
    if (!raw) return null
    try {
      const value = JSON.parse(decodeURIComponent(raw.slice(cookieName.length + 1))) as { nonce?: unknown; verifier?: unknown }
      return typeof value.nonce === 'string' && typeof value.verifier === 'string' ? { nonce: value.nonce, verifier: value.verifier } : null
    } catch {
      return null
    }
  }
  const sessionOf = async (request: Request, config: ProvisioningConfig) => {
    const raw = (request.headers.get('cookie') ?? '').split(';').map(part => part.trim()).find(part => part.startsWith(`${sessionCookieName}=`))
    if (!raw) return null
    try {
      const session = await decode({ secret: config.stateSecret, token: raw.slice(sessionCookieName.length + 1) })
      if (!session || typeof session.userId !== 'string' || typeof session.requestId !== 'string' ||
          typeof session.refreshToken !== 'string' || typeof session.exp !== 'number' || session.exp * 1000 <= Date.now()) return null
      return { userId: session.userId, requestId: session.requestId, refreshToken: session.refreshToken, expires: session.exp * 1000 }
    } catch {
      return null
    }
  }
  // Only an owner of the request's organization, and only while it is waiting.
  function pendingFor(userId: string, id: string): { found: OidcRequest } | { response: NextResponse } {
    const found = dependencies.store().request(id)
    if (!found || dependencies.organizationRole(userId, found.organizationId) !== 'owner') return { response: json('Request not found.', 404) }
    if (found.status !== 'pending') return { response: json('This request has already been decided.', 409) }
    return { found }
  }

  return {
    // Sends the owner to sign in to Azure.
    async start(request: Request, id: string) {
      const user = await dependencies.identity()
      if (!user) return json('Please sign in first.', 401)
      const config = dependencies.config()
      if (!config) return json('Creating the identity from CloudBlueprint is not set up on this server. Use the manual route.', 503)
      const pending = pendingFor(user.id, id)
      if ('response' in pending) return pending.response
      const { verifier, challenge, nonce } = newChallenge()
      const state = signState({ requestId: id, userId: user.id, nonce, expires: stateExpiry() }, config.stateSecret)
      const response = NextResponse.redirect(authorizeUrl(config, pending.found.tenantId, state, challenge), 302)
      response.cookies.set(cookieName, JSON.stringify({ nonce, verifier }), { httpOnly: true, sameSite: 'lax', secure: (dependencies.origin() ?? '').startsWith('https:'), path: cookiePath, maxAge: 600 })
      response.cookies.set(sessionCookieName, '', { path: cookiePath, maxAge: 0 })
      return response
    },

    // Microsoft sends the owner back here with a sign-in code. Everything is checked again before anything is created.
    async callback(request: Request) {
      const user = await dependencies.identity()
      if (!user) return redirect('/sign-in')
      const config = dependencies.config()
      const url = new URL(request.url)
      const state = config ? verifyState(url.searchParams.get('state') ?? '', config.stateSecret) : null
      const cookie = cookieOf(request)
      if (!config || !state || !cookie || cookie.nonce !== state.nonce || state.userId !== user.id) return redirect('/pipelines')
      const pending = pendingFor(user.id, state.requestId)
      if ('response' in pending) return redirect('/pipelines')
      const { found } = pending
      const store = dependencies.store()
      const fail = (message: string, steps: string[] = []) => { store.recordError(found.id, message, steps); return redirect(page(found.id, 'failed')) }
      const code = url.searchParams.get('code')
      if (!code) {
        const reason = url.searchParams.get('error')
        return fail(reason === 'access_denied' ? 'The sign-in was cancelled, or consent for the CloudBlueprint app was not given in this tenant.' : `Microsoft did not complete the sign-in${reason ? ` (${reason})` : ''}.`)
      }
      try {
        const refreshToken = await redeemSignIn(config, found.tenantId, code, cookie.verifier, dependencies.fetch)
        const session = await encode({ secret: config.stateSecret, maxAge: sessionSeconds, token: { userId: user.id, requestId: found.id, refreshToken } })
        if (session.length > 3500) return fail('The Azure sign-in session is too large for this browser. Use the manual route.')
        const response = redirect(page(found.id, 'ready'))
        response.cookies.set(sessionCookieName, session, { httpOnly: true, sameSite: 'strict', secure: (dependencies.origin() ?? '').startsWith('https:'), path: cookiePath, maxAge: sessionSeconds })
        return response
      } catch (error) {
        if (error instanceof ProvisioningError) return fail(error.message, error.steps)
        console.error('Azure sign-in failed:', error instanceof Error ? error.name : 'unknown')
        return fail('Something went wrong while signing in to Azure. Try again or use the manual route.')
      }
    },

    async session(request: Request) {
      const user = await dependencies.identity()
      if (!user) return json('Please sign in first.', 401)
      const config = dependencies.config()
      if (!config) return json('Creating the identity from CloudBlueprint is not set up on this server.', 503)
      const id = new URL(request.url).searchParams.get('requestId') ?? ''
      const pending = pendingFor(user.id, id)
      if ('response' in pending) return pending.response
      const session = await sessionOf(request, config)
      return NextResponse.json({ expires: session?.userId === user.id && session.requestId === id ? session.expires : null }, { headers: noStore })
    },

    async create(request: Request) {
      if (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin()) return json('Request origin is not allowed.', 403)
      const user = await dependencies.identity()
      if (!user) return json('Please sign in first.', 401)
      const config = dependencies.config()
      if (!config) return json('Creating the identity from CloudBlueprint is not set up on this server.', 503)
      const id = new URL(request.url).searchParams.get('requestId') ?? ''
      const pending = pendingFor(user.id, id)
      if ('response' in pending) return pending.response
      const session = await sessionOf(request, config)
      if (!session || session.userId !== user.id || session.requestId !== id) return json('Your Azure sign-in has expired. Sign in again.', 401)
      const { found } = pending
      const store = dependencies.store()
      const clear = (response: NextResponse) => {
        response.cookies.set(sessionCookieName, '', { path: cookiePath, maxAge: 0 })
        return response
      }
      try {
        const tokens = await refreshSignIn(config, found.tenantId, session.refreshToken, dependencies.fetch)
        const granted = await provision(found, tokens, { fetch: dependencies.fetch, sleep: dependencies.sleep })
        const name = user.name || 'An organization owner'
        const approved = store.approve(found.id, { id: user.id, name }, granted)
        if (typeof approved === 'string') return clear(json(approved, 409))
        dependencies.notifications().notify([approved.requestedBy], { kind: 'oidc-request', title: 'Your Azure access request was approved. The identity details are on the request.', body: `${approved.appName}, created by ${name}`, link: `/pipelines/requests/${approved.id}` }, user.id)
        return clear(NextResponse.json({ success: true }, { headers: noStore }))
      } catch (error) {
        if (error instanceof ProvisioningError) {
          store.recordError(found.id, error.message, error.steps)
          return clear(json(error.message, 400))
        }
        console.error('Creating the Azure identity failed:', error instanceof Error ? error.name : 'unknown')
        const message = 'Something went wrong while creating the identity in Azure. Nothing was removed; try again or use the manual route.'
        store.recordError(found.id, message, [])
        return clear(json(message, 500))
      }
    },
  }
}
