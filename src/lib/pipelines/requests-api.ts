import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { NotificationStore } from '../notifications'
import type { AccessibleProject, OrganizationMember, OrganizationRole, OrganizationSummary } from '../project-store'
import { allow } from '../rate-limit'
import { appNameFor, githubSubject, runbook, scopeOf } from './runbook'
import type { OidcRequest, PipelineStore } from './store'
import { pipelineRoles } from './templates'

const noStore = { 'Cache-Control': 'no-store' }
const guid = z.string().uuid()
const idSchema = z.string().uuid()

const createSchema = z.object({
  projectId: guid,
  pipelineId: guid.optional(),
  // A short label that keeps the apps of one repository apart, such as dev or prod-network.
  purpose: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,23}$/, 'Use letters, numbers and dashes, up to 24 characters.'),
  branch: z.string().regex(/^[A-Za-z0-9._/-]{1,100}$/).refine(value => !value.includes('..') && !value.startsWith('/') && !value.endsWith('/'), 'Use a valid branch name.'),
  tenantId: guid,
  subscriptionId: guid,
  scopeKind: z.enum(['resourceGroup', 'subscription']),
  resourceGroup: z.string().regex(/^[\w.()-]{1,90}$/).refine(value => !value.endsWith('.')).optional(),
  role: z.enum(pipelineRoles as [string, ...string[]]),
  justification: z.string().trim().min(10, 'Say what the pipeline will deploy and why it needs this access.').max(500),
}).strict().refine(value => value.scopeKind === 'subscription' || !!value.resourceGroup, { message: 'Enter the resource group.', path: ['resourceGroup'] })

const approveSchema = z.object({ clientId: guid, tenantId: guid, subscriptionId: guid, note: z.string().trim().max(500).optional() }).strict()
const noteSchema = z.object({ note: z.string().trim().min(1, 'Give a reason.').max(500) }).strict()
const emptySchema = z.object({}).strict()

interface Projects {
  access(userId: string, projectId: string): AccessibleProject | undefined
  organizationRole(userId: string, organizationId: string): OrganizationRole | null
  organizations(userId: string): OrganizationSummary[]
  organizationMembers(organizationId: string): OrganizationMember[]
}

export function createOidcRequestHandlers(dependencies: {
  identity: () => Promise<{ id: string; name?: string | null } | null>
  projects: () => Projects
  // The repository linked to a project, as owner/name.
  repositoryOf: (projectId: string) => string | null
  store: () => PipelineStore
  notifications: () => Pick<NotificationStore, 'notify'>
  origin: () => string | undefined
  // Whether an owner can create the identity by signing in to Azure from CloudBlueprint, and the address that starts it.
  azure?: { available: () => boolean }
}) {
  async function authorize(request: Request, write: boolean) {
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in first.' }, { status: 401, headers: noStore }) }
    if (write && (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin())) return { response: NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403, headers: noStore }) }
    return { user: { id: user.id, name: user.name || 'A project member' } }
  }
  const body = async (request: Request) => { try { return await request.json() } catch { return null } }
  const owners = (organizationId: string) => dependencies.projects().organizationMembers(organizationId).filter(member => member.role === 'owner').map(member => member.userId)
  const isOwner = (userId: string, organizationId: string) => dependencies.projects().organizationRole(userId, organizationId) === 'owner'
  const notFound = () => NextResponse.json({ error: 'Request not found.' }, { status: 404, headers: noStore })
  const invalid = (error: z.ZodError) => NextResponse.json({ error: error.issues[0]?.message ?? 'Invalid request.' }, { status: 400, headers: noStore })

  // The requester and the owners of the organization see a request; nobody else knows it exists.
  function visible(userId: string, id: string): { found: OidcRequest; owner: boolean } | undefined {
    if (!idSchema.safeParse(id).success) return undefined
    const found = dependencies.store().request(id)
    if (!found) return undefined
    const owner = isOwner(userId, found.organizationId)
    return found.requestedBy === userId || owner ? { found, owner } : undefined
  }

  function view(found: OidcRequest, owner: boolean) {
    return { request: found, scope: scopeOf(found), canDecide: owner && found.status === 'pending', canRevoke: owner && found.status === 'approved', azureSignIn: owner && found.status === 'pending' && !!dependencies.azure?.available(), ...(owner ? { runbook: runbook(found) } : {}) }
  }

  // Shared by every decision: the response, and a notification to the person who asked.
  function decided(result: OidcRequest | 'not-pending' | 'not-approved' | 'missing', decider: { id: string; name: string }, outcome: 'approved' | 'rejected' | 'revoked') {
    if (typeof result === 'string') return NextResponse.json({ error: result === 'missing' ? 'Request not found.' : 'This request is no longer in a state that allows that.' }, { status: result === 'missing' ? 404 : 409, headers: noStore })
    const text = { approved: 'approved. The identity details are on the request.', rejected: `rejected: ${result.decisionNote ?? ''}`, revoked: `revoked: ${result.decisionNote ?? ''}` }[outcome]
    dependencies.notifications().notify([result.requestedBy], { kind: 'oidc-request', title: `Your Azure access request was ${text}`.slice(0, 200), body: `${result.appName}, decided by ${decider.name}`, link: `/pipelines/requests/${result.id}` }, decider.id)
    return NextResponse.json(view(result, true), { headers: noStore })
  }

  return {
    async create(request: Request) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      const parsed = createSchema.safeParse(await body(request))
      if (!parsed.success) return invalid(parsed.error)
      const project = dependencies.projects().access(auth.user.id, parsed.data.projectId)
      if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404, headers: noStore })
      const repository = dependencies.repositoryOf(project.id)
      if (!repository) return NextResponse.json({ error: 'Link a repository to this project first; the access is for that repository.', code: 'repository-not-linked' }, { status: 409, headers: noStore })
      const store = dependencies.store()
      if (parsed.data.pipelineId) {
        const pipeline = store.pipeline(parsed.data.pipelineId)
        if (!pipeline || pipeline.projectId !== project.id) return NextResponse.json({ error: 'Pipeline not found.' }, { status: 404, headers: noStore })
        if (pipeline.status !== 'draft') return NextResponse.json({ error: 'This pipeline already has an identity or a pending request.' }, { status: 409, headers: noStore })
      }
      if (!allow(`oidc-request:${auth.user.id}`, 10, 3_600_000)) return NextResponse.json({ error: 'Too many requests. Try again later.' }, { status: 429, headers: noStore })
      const [owner, repo] = repository.split('/')
      const created = store.createRequest({
        organizationId: project.organizationId, projectId: project.id, pipelineId: parsed.data.pipelineId ?? null, requestedBy: auth.user.id, requestedByName: auth.user.name,
        purpose: parsed.data.purpose, githubOwner: owner, githubRepo: repo, branch: parsed.data.branch, subject: githubSubject(owner, repo, parsed.data.branch), tenantId: parsed.data.tenantId,
        subscriptionId: parsed.data.subscriptionId, scopeKind: parsed.data.scopeKind, resourceGroup: parsed.data.scopeKind === 'resourceGroup' ? parsed.data.resourceGroup : null,
        role: parsed.data.role as OidcRequest['role'], appName: appNameFor(project.organizationName, repo, parsed.data.purpose), justification: parsed.data.justification,
      })
      dependencies.notifications().notify(owners(project.organizationId), {
        kind: 'oidc-request', title: `${auth.user.name} asked for Azure access`, body: `${created.role} for ${owner}/${repo} on ${created.scopeKind === 'subscription' ? 'a subscription' : `resource group ${created.resourceGroup}`}`, link: `/pipelines/requests/${created.id}`,
      }, auth.user.id)
      return NextResponse.json(view(created, isOwner(auth.user.id, project.organizationId)), { status: 201, headers: noStore })
    },

    // The person's own requests, and for an owner the requests of the organizations they own.
    async list(request: Request) {
      const auth = await authorize(request, false)
      if (auth.response) return auth.response
      const store = dependencies.store()
      const owned = dependencies.projects().organizations(auth.user.id).filter(organization => organization.role === 'owner').map(organization => organization.id)
      const review = store.requestsOf(owned)
      // Everyone owns their personal workspace, so owning is only worth a review tab when it is a shared organization or something is waiting there.
      const sharesOwnership = dependencies.projects().organizations(auth.user.id).some(organization => organization.role === 'owner' && !organization.personal)
      return NextResponse.json({ mine: store.requestsBy(auth.user.id), review, pending: store.pendingCount(owned), isOwner: sharesOwnership || review.length > 0 }, { headers: noStore })
    },

    async get(request: Request, id: string) {
      const auth = await authorize(request, false)
      if (auth.response) return auth.response
      const seen = visible(auth.user.id, id)
      return seen ? NextResponse.json(view(seen.found, seen.owner), { headers: noStore }) : notFound()
    },

    // The owner made the identity by hand and returns what it is. It has to be for the tenant and subscription that were asked for.
    async approve(request: Request, id: string) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      const seen = visible(auth.user.id, id)
      if (!seen) return notFound()
      if (!seen.owner) return NextResponse.json({ error: 'Only an organization owner can decide this request.' }, { status: 403, headers: noStore })
      const parsed = approveSchema.safeParse(await body(request))
      if (!parsed.success) return invalid(parsed.error)
      if (parsed.data.tenantId.toLowerCase() !== seen.found.tenantId.toLowerCase() || parsed.data.subscriptionId.toLowerCase() !== seen.found.subscriptionId.toLowerCase()) {
        return NextResponse.json({ error: 'The tenant and subscription must be the ones that were requested. Reject the request if something else is needed.' }, { status: 400, headers: noStore })
      }
      const result = dependencies.store().approve(id, { id: auth.user.id, name: auth.user.name }, { method: 'manual', clientId: parsed.data.clientId, tenantId: seen.found.tenantId, subscriptionId: seen.found.subscriptionId, role: seen.found.role, note: parsed.data.note })
      return decided(result, auth.user, 'approved')
    },

    async reject(request: Request, id: string) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      const seen = visible(auth.user.id, id)
      if (!seen) return notFound()
      if (!seen.owner) return NextResponse.json({ error: 'Only an organization owner can decide this request.' }, { status: 403, headers: noStore })
      const parsed = noteSchema.safeParse(await body(request))
      if (!parsed.success) return invalid(parsed.error)
      return decided(dependencies.store().reject(id, { id: auth.user.id, name: auth.user.name }, parsed.data.note), auth.user, 'rejected')
    },

    async revoke(request: Request, id: string) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      const seen = visible(auth.user.id, id)
      if (!seen) return notFound()
      if (!seen.owner) return NextResponse.json({ error: 'Only an organization owner can revoke this access.' }, { status: 403, headers: noStore })
      const parsed = noteSchema.safeParse(await body(request))
      if (!parsed.success) return invalid(parsed.error)
      return decided(dependencies.store().revoke(id, { id: auth.user.id, name: auth.user.name }, parsed.data.note), auth.user, 'revoked')
    },

    // Only the person who asked can withdraw a request that is still waiting.
    async cancel(request: Request, id: string) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      if (!emptySchema.safeParse(await body(request) ?? {}).success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400, headers: noStore })
      const seen = visible(auth.user.id, id)
      if (!seen || seen.found.requestedBy !== auth.user.id) return notFound()
      const result = dependencies.store().cancel(id, auth.user.id)
      if (typeof result === 'string') return NextResponse.json({ error: 'This request has already been decided.' }, { status: 409, headers: noStore })
      return NextResponse.json(view(result, seen.owner), { headers: noStore })
    }
  }
}
