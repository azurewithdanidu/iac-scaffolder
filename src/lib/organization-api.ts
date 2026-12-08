import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { Organization, OrganizationInviteRole, OrganizationMember, OrganizationRole, OrganizationSummary } from './project-store'

interface OrganizationRepository {
  organizations(userId: string): OrganizationSummary[]
  organization(organizationId: string): Organization | undefined
  organizationRole(userId: string, organizationId: string): OrganizationRole | null
  createOrganization(userId: string, displayName: string, name: string): Organization
  renameOrganization(organizationId: string, name: string): boolean
  deleteOrganization(organizationId: string): 'deleted' | 'not-empty' | 'personal' | 'missing'
  organizationMembers(organizationId: string): OrganizationMember[]
  projectsOfOrganization(organizationId: string): Array<{ id: string; name: string }>
  createOrganizationInvite(organizationId: string, role: OrganizationInviteRole, createdBy: string): { token: string; expiresAt: string }
  setOrganizationMemberRole(organizationId: string, userId: string, role: OrganizationRole): boolean
  removeOrganizationMember(organizationId: string, userId: string): boolean
}

const noStore = { 'Cache-Control': 'no-store' }
const nameSchema = z.object({ name: z.string().trim().min(1).max(100) }).strict()
const roleSchema = z.enum(['owner', 'admin', 'member'])
const idSchema = z.string().uuid()

export function createOrganizationHandlers(dependencies: {
  configured: () => boolean
  identity: () => Promise<{ id: string; name?: string | null } | null>
  store: () => OrganizationRepository
  origin: () => string | undefined
}) {
  async function authorize(request: Request, organizationId: string | null, write: boolean) {
    if (!dependencies.configured()) return { response: NextResponse.json({ error: 'Sign-in is not configured.' }, { status: 503 }) }
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in first.' }, { status: 401 }) }
    if (write && (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin())) {
      return { response: NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 }) }
    }
    let role: OrganizationRole | null = null
    if (organizationId !== null) {
      role = idSchema.safeParse(organizationId).success ? dependencies.store().organizationRole(user.id, organizationId) : null
      if (!role) return { response: NextResponse.json({ error: 'Organization not found.' }, { status: 404 }) }
    }
    return { user, role }
  }
  const forbidden = (message: string) => NextResponse.json({ error: message }, { status: 403 })
  const bodyOf = async (request: Request) => { try { return await request.json() } catch { return null } }
  const isAdmin = (role: OrganizationRole | null) => role === 'owner' || role === 'admin'

  return {
    async list(request: Request) {
      const auth = await authorize(request, null, false)
      if (auth.response) return auth.response
      return NextResponse.json({ organizations: dependencies.store().organizations(auth.user.id) }, { headers: noStore })
    },
    async create(request: Request) {
      const auth = await authorize(request, null, true)
      if (auth.response) return auth.response
      const parsed = nameSchema.safeParse(await bodyOf(request))
      if (!parsed.success) return NextResponse.json({ error: 'Enter an organization name of up to 100 characters.' }, { status: 400 })
      const organization = dependencies.store().createOrganization(auth.user.id, auth.user.name || 'Owner', parsed.data.name)
      return NextResponse.json({ organization }, { status: 201, headers: noStore })
    },
    async get(request: Request, organizationId: string) {
      const auth = await authorize(request, organizationId, false)
      if (auth.response) return auth.response
      const store = dependencies.store()
      return NextResponse.json({
        organization: store.organization(organizationId), role: auth.role, userId: auth.user.id,
        members: store.organizationMembers(organizationId), projects: isAdmin(auth.role) ? store.projectsOfOrganization(organizationId) : [],
      }, { headers: noStore })
    },
    async rename(request: Request, organizationId: string) {
      const auth = await authorize(request, organizationId, true)
      if (auth.response) return auth.response
      if (!isAdmin(auth.role)) return forbidden('Only organization admins can do this.')
      const parsed = nameSchema.safeParse(await bodyOf(request))
      if (!parsed.success) return NextResponse.json({ error: 'Enter an organization name of up to 100 characters.' }, { status: 400 })
      dependencies.store().renameOrganization(organizationId, parsed.data.name)
      return NextResponse.json({ organization: dependencies.store().organization(organizationId) }, { headers: noStore })
    },
    async remove(request: Request, organizationId: string) {
      const auth = await authorize(request, organizationId, true)
      if (auth.response) return auth.response
      if (auth.role !== 'owner') return forbidden('Only the organization owner can delete it.')
      const result = dependencies.store().deleteOrganization(organizationId)
      if (result === 'personal') return NextResponse.json({ error: 'A personal workspace cannot be deleted.' }, { status: 409 })
      if (result === 'not-empty') return NextResponse.json({ error: 'Delete or move the organization’s projects first.' }, { status: 409 })
      return NextResponse.json({ ok: true }, { headers: noStore })
    },
    async invite(request: Request, organizationId: string) {
      const auth = await authorize(request, organizationId, true)
      if (auth.response) return auth.response
      if (!isAdmin(auth.role)) return forbidden('Only organization admins can invite people.')
      const parsed = z.object({ role: roleSchema }).strict().safeParse(await bodyOf(request))
      if (!parsed.success) return NextResponse.json({ error: 'Choose a role for the invitation.' }, { status: 400 })
      if (parsed.data.role === 'owner' && auth.role !== 'owner') return forbidden('Only an owner can invite another owner.')
      const invite = dependencies.store().createOrganizationInvite(organizationId, parsed.data.role, auth.user.id)
      return NextResponse.json({ path: `/join/${invite.token}`, expiresAt: invite.expiresAt, role: parsed.data.role }, { status: 201, headers: noStore })
    },
    async setRole(request: Request, organizationId: string) {
      const auth = await authorize(request, organizationId, true)
      if (auth.response) return auth.response
      if (!isAdmin(auth.role)) return forbidden('Only organization admins can change roles.')
      const parsed = z.object({ userId: z.string().min(1).max(200), role: roleSchema }).strict().safeParse(await bodyOf(request))
      if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
      const target = dependencies.store().organizationRole(parsed.data.userId, organizationId)
      if ((target === 'owner' || parsed.data.role === 'owner') && auth.role !== 'owner') return forbidden('Only an owner can make someone an owner or change an owner’s role.')
      if (parsed.data.userId === auth.user.id && auth.role !== 'owner') return forbidden('Ask another admin to change your role.')
      if (!dependencies.store().setOrganizationMemberRole(organizationId, parsed.data.userId, parsed.data.role)) {
        return target === 'owner' ? NextResponse.json({ error: 'An organization needs at least one owner. Make someone else an owner first.' }, { status: 409 }) : NextResponse.json({ error: 'Member not found.' }, { status: 404 })
      }
      return NextResponse.json({ members: dependencies.store().organizationMembers(organizationId) }, { headers: noStore })
    },
    async removeMember(request: Request, organizationId: string) {
      const auth = await authorize(request, organizationId, true)
      if (auth.response) return auth.response
      const parsed = z.object({ userId: z.string().min(1).max(200) }).strict().safeParse(await bodyOf(request))
      if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
      if (parsed.data.userId !== auth.user.id && !isAdmin(auth.role)) return forbidden('Only organization admins can remove people.')
      const target = dependencies.store().organizationRole(parsed.data.userId, organizationId)
      if (target === 'owner' && auth.role !== 'owner') return forbidden('Only an owner can remove an owner.')
      if (!dependencies.store().removeOrganizationMember(organizationId, parsed.data.userId)) {
        return target === 'owner' ? NextResponse.json({ error: 'An organization needs at least one owner. Make someone else an owner, or delete the organization.' }, { status: 409 }) : NextResponse.json({ error: 'Member not found.' }, { status: 404 })
      }
      return NextResponse.json({ members: dependencies.store().organizationMembers(organizationId) }, { headers: noStore })
    },
  }
}
