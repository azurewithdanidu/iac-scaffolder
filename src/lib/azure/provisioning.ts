import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { credentialNameFor, federatedAudience, githubIssuer, roleDefinitionPath, scopeOf } from '../pipelines/runbook'
import type { Granted, OidcRequest } from '../pipelines/store'

// Creates, with the owner's own Azure sign-in, the identity a pipeline request asks for: the app registration, its service principal, the GitHub
// federated credential and the role assignment. Everything the owner is allowed to do in their tenant is all this can do. Tokens live inside one
// request and are never logged.

export interface ProvisioningConfig { clientId: string; clientSecret: string; redirectUri: string; stateSecret: string }

export function getProvisioningConfig(env: Record<string, string | undefined> = process.env): ProvisioningConfig | null {
  const clientId = env.AZURE_PROVISIONING_CLIENT_ID
  const clientSecret = env.AZURE_PROVISIONING_CLIENT_SECRET
  const appUrl = env.NEXTAUTH_URL
  const stateSecret = env.NEXTAUTH_SECRET
  if (!clientId || !/^[0-9a-f-]{36}$/i.test(clientId) || !clientSecret || !appUrl || !stateSecret || stateSecret.length < 32) return null
  return { clientId, clientSecret, redirectUri: `${new URL(appUrl).origin}/api/azure-provisioning/callback`, stateSecret }
}

export const graphScope = 'https://graph.microsoft.com/Application.ReadWrite.All offline_access openid'
export const armScope = 'https://management.azure.com/user_impersonation offline_access'
const loginHost = 'https://login.microsoftonline.com'
const stateLifetimeMs = 10 * 60 * 1000

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url')

// The signed state that travels through Microsoft and back: which request, which person, and a nonce that must match the cookie we set.
export interface ProvisioningState { requestId: string; userId: string; nonce: string; expires: number }

export function signState(state: ProvisioningState, secret: string): string {
  const payload = b64(JSON.stringify(state))
  return `${payload}.${b64(createHmac('sha256', secret).update(payload).digest())}`
}

export function verifyState(token: string, secret: string, now = Date.now()): ProvisioningState | null {
  const [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra !== undefined) return null
  const expected = createHmac('sha256', secret).update(payload).digest()
  const given = Buffer.from(signature, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const state = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as ProvisioningState
    return typeof state.requestId === 'string' && typeof state.userId === 'string' && typeof state.nonce === 'string' && state.expires > now ? state : null
  } catch {
    return null
  }
}

export function newChallenge() {
  const verifier = b64(randomBytes(48))
  return { verifier, challenge: b64(createHash('sha256').update(verifier).digest()), nonce: b64(randomBytes(18)) }
}

export const stateExpiry = (now = Date.now()) => now + stateLifetimeMs

// Sends the owner to sign in to the tenant the request is for.
export function authorizeUrl(config: ProvisioningConfig, tenantId: string, state: string, challenge: string): string {
  const query = new URLSearchParams({
    client_id: config.clientId, response_type: 'code', redirect_uri: config.redirectUri, response_mode: 'query', scope: graphScope, state,
    code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
  })
  return `${loginHost}/${tenantId}/oauth2/v2.0/authorize?${query}`
}

export class ProvisioningError extends Error {
  constructor(message: string, public readonly steps: string[], public readonly code: 'consent' | 'sign-in' | 'entra-role' | 'azure-role' | 'tenant' | 'failed' = 'failed') {
    super(message)
  }
}

type Fetch = typeof fetch
interface TokenResponse { access_token?: string; refresh_token?: string; error?: string; error_description?: string }

async function token(config: ProvisioningConfig, tenantId: string, form: Record<string, string>, request: Fetch): Promise<TokenResponse> {
  const response = await request(`${loginHost}/${tenantId}/oauth2/v2.0/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, cache: 'no-store', signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...form }),
  })
  const body = await response.json().catch(() => ({})) as TokenResponse
  if (!response.ok || !body.access_token) {
    const consent = /AADSTS65001|AADSTS90094|AADSTS700016|consent/i.test(`${body.error ?? ''} ${body.error_description ?? ''}`)
    throw new ProvisioningError(consent
      ? 'A tenant administrator must consent to the CloudBlueprint app for this tenant first. Ask them to open the consent link on the request, or use the manual route.'
      : `Microsoft did not accept the sign-in${body.error ? ` (${body.error})` : ''}. Try again.`, [], consent ? 'consent' : 'sign-in')
  }
  return body
}

export async function redeemSignIn(config: ProvisioningConfig, tenantId: string, code: string, verifier: string, request: Fetch = fetch): Promise<string> {
  const first = await token(config, tenantId, { grant_type: 'authorization_code', code, redirect_uri: config.redirectUri, code_verifier: verifier, scope: graphScope }, request)
  if (tokenTenant(first.access_token as string)?.toLowerCase() !== tenantId.toLowerCase()) {
    throw new ProvisioningError('You signed in to a different tenant than the one the request is for. Sign in with an account of that tenant.', [], 'tenant')
  }
  if (!first.refresh_token) throw new ProvisioningError('Microsoft did not allow the follow-up sign-in for Azure. Try again.', [], 'sign-in')
  return first.refresh_token
}

export async function refreshSignIn(config: ProvisioningConfig, tenantId: string, refreshToken: string, request: Fetch = fetch): Promise<{ graph: string; arm: string }> {
  const first = await token(config, tenantId, { grant_type: 'refresh_token', refresh_token: refreshToken, scope: graphScope }, request)
  if (tokenTenant(first.access_token as string)?.toLowerCase() !== tenantId.toLowerCase()) {
    throw new ProvisioningError('You signed in to a different tenant than the one the request is for. Sign in with an account of that tenant.', [], 'tenant')
  }
  const second = await token(config, tenantId, { grant_type: 'refresh_token', refresh_token: first.refresh_token ?? refreshToken, scope: armScope }, request)
  return { graph: first.access_token as string, arm: second.access_token as string }
}

// The tenant a token was issued for. The token came straight from Microsoft's token endpoint over TLS, so its claims are read, not verified.
export function tokenTenant(accessToken: string): string | undefined {
  try {
    return (JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8')) as { tid?: string }).tid
  } catch {
    return undefined
  }
}

// A role assignment's id is derived from what it grants, so a retry finds the assignment it already made.
export function roleAssignmentId(scope: string, principalId: string, roleDefinition: string): string {
  const bytes = createHash('sha1').update(`${scope}|${principalId}|${roleDefinition}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const entraRoleMessage = 'Microsoft Entra refused to create the app. Your account needs the Application Administrator or Cloud Application Administrator role (or the right to register applications), and the CloudBlueprint app needs consent in this tenant.'
const azureRoleMessage = (scope: string, role: string) => `Azure refused to assign ${role} at ${scope}. Your account needs a role that can assign roles there: Owner, User Access Administrator or Role Based Access Control Administrator.`

export async function provision(
  request: OidcRequest, tokens: { graph: string; arm: string }, options: { fetch?: Fetch; sleep?: (ms: number) => Promise<void> } = {},
): Promise<Granted> {
  const call = options.fetch ?? fetch
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const steps: string[] = []
  const uniqueName = `cb-${request.id.replace(/-/g, '')}`

  async function graph(method: string, path: string, body?: object, headers: Record<string, string> = {}) {
    const response = await call(`https://graph.microsoft.com/v1.0${path}`, {
      method, cache: 'no-store', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${tokens.graph}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined,
    })
    const data = response.status === 204 ? {} : await response.json().catch(() => ({})) as Record<string, unknown>
    return { status: response.status, ok: response.ok, data: data as Record<string, string> & { error?: { message?: string } } }
  }
  const failed = (what: string, result: { status: number; data: { error?: { message?: string } } }): never => {
    if (result.status === 401) throw new ProvisioningError('Your sign-in expired. Start again.', steps, 'sign-in')
    if (result.status === 403) throw new ProvisioningError(entraRoleMessage, steps, 'entra-role')
    throw new ProvisioningError(`${what} failed (${result.status}${result.data.error?.message ? `: ${result.data.error.message}` : ''}).`, steps)
  }

  // 1. The app registration. Upserted by a name taken from the request, so another attempt finds the same app.
  const upsert = await graph('PATCH', `/applications(uniqueName='${uniqueName}')`, { displayName: request.appName, signInAudience: 'AzureADMyOrg', description: `Created by CloudBlueprint for ${request.githubOwner}/${request.githubRepo}.` }, { Prefer: 'create-if-missing' })
  if (!upsert.ok) failed('Creating the app registration', upsert)
  const app = await graph('GET', `/applications(uniqueName='${uniqueName}')?$select=id,appId`)
  if (!app.ok || !app.data.id || !app.data.appId) failed('Reading the app registration', app)
  steps.push(`App registration ${request.appName} (${app.data.appId})`)

  // 2. Its service principal, which is what Azure gives a role to.
  let principal = await graph('GET', `/servicePrincipals(appId='${app.data.appId}')?$select=id`)
  if (principal.status === 404) {
    const created = await graph('POST', '/servicePrincipals', { appId: app.data.appId })
    principal = created.ok ? created : await graph('GET', `/servicePrincipals(appId='${app.data.appId}')?$select=id`)
  }
  if (!principal.ok || !principal.data.id) failed('Creating the service principal', principal)
  steps.push(`Service principal ${principal.data.id}`)

  // 3. Trust GitHub for this repository and branch.
  const credential = credentialNameFor(request.githubOwner, request.githubRepo, request.branch)
  const trust = await graph('PATCH', `/applications/${app.data.id}/federatedIdentityCredentials(name='${credential}')`, { issuer: githubIssuer, subject: request.subject, audiences: [federatedAudience], description: `GitHub Actions for ${request.githubOwner}/${request.githubRepo} on ${request.branch}` }, { Prefer: 'create-if-missing' })
  if (!trust.ok) failed('Creating the federated credential', trust)
  steps.push(`Federated credential for ${request.subject}`)

  // 4. The role, at the scope that was asked for. A service principal that was just created may not have reached Azure yet, so this waits and tries again.
  const scope = scopeOf(request)
  const assignment = roleAssignmentId(scope, principal.data.id, roleDefinitionPath(request))
  for (let attempt = 1; ; attempt++) {
    const response = await call(`https://management.azure.com${scope}/providers/Microsoft.Authorization/roleAssignments/${assignment}?api-version=2022-04-01`, {
      method: 'PUT', cache: 'no-store', signal: AbortSignal.timeout(30000), headers: { Authorization: `Bearer ${tokens.arm}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ properties: { roleDefinitionId: roleDefinitionPath(request), principalId: principal.data.id, principalType: 'ServicePrincipal' } }),
    })
    const data = await response.json().catch(() => ({})) as { error?: { code?: string; message?: string } }
    if (response.ok || data.error?.code === 'RoleAssignmentExists') break
    if (response.status === 401) throw new ProvisioningError('Your sign-in expired. Start again.', steps, 'sign-in')
    if (response.status === 403) throw new ProvisioningError(azureRoleMessage(scope, request.role), steps, 'azure-role')
    if (data.error?.code === 'PrincipalNotFound' && attempt < 6) { await sleep(5000); continue }
    throw new ProvisioningError(`Assigning the role failed (${response.status}${data.error?.message ? `: ${data.error.message}` : ''}).`, steps)
  }
  steps.push(`${request.role} role at ${scope}`)

  return {
    method: 'azure', clientId: app.data.appId, tenantId: request.tenantId, subscriptionId: request.subscriptionId, role: request.role, applicationObjectId: app.data.id,
    servicePrincipalObjectId: principal.data.id, roleAssignmentId: assignment, steps,
  }
}
