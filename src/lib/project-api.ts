import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { Project } from './project-store'

interface ProjectRepository {
  list(userId: string): Array<Project & { role?: string; owner?: boolean }>
  create(userId: string, input: { name: string; description: string }, organizationId?: string): Project | null
}

const projectSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(300),
}).strict()
const newProjectSchema = projectSchema.extend({ organizationId: z.string().uuid().optional() }).strict()

export function createProjectHandlers(dependencies: {
  configured: () => boolean
  identity: () => Promise<{ id: string } | null>
  store: () => ProjectRepository
  origin: () => string | undefined
}) {
  async function authorize() {
    if (!dependencies.configured()) {
      return { response: NextResponse.json({ error: 'Sign-in is not configured.' }, { status: 503 }) }
    }
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in to access your projects.' }, { status: 401 }) }
    return { user }
  }

  return {
    async GET() {
      try {
        const result = await authorize()
        if (result.response) return result.response
        return NextResponse.json({ projects: dependencies.store().list(result.user.id) }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        console.error('Unable to load projects:', error)
        return NextResponse.json({ error: 'Unable to load your projects. Please try again.' }, { status: 500 })
      }
    },
    async POST(request: Request) {
      try {
        const result = await authorize()
        if (result.response) return result.response
        if (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin()) {
          return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 })
        }
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return NextResponse.json({ error: 'Invalid project data.' }, { status: 400 })
        }
        const parsed = newProjectSchema.safeParse(body)
        if (!parsed.success) {
          return NextResponse.json({ error: 'Enter a project name of up to 100 characters and a description of up to 300 characters.' }, { status: 400 })
        }
        const { organizationId, ...details } = parsed.data
        const project = dependencies.store().create(result.user.id, details, organizationId)
        if (!project) return NextResponse.json({ error: 'You are not a member of this organization.' }, { status: 403 })
        return NextResponse.json({ project }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        console.error('Unable to create project:', error)
        return NextResponse.json({ error: 'Unable to create your project. Please try again.' }, { status: 500 })
      }
    },
  }
}

const projectIdSchema = z.string().uuid()

export function createProjectItemHandlers(dependencies: {
  configured: () => boolean
  identity: () => Promise<{ id: string } | null>
  store: () => {
    update(userId: string, projectId: string, input: { name: string; description: string }): Project | undefined
    delete(userId: string, projectId: string): boolean
    isLandingZone?(projectId: string): boolean
  }
  origin: () => string | undefined
}) {
  async function authorize(request: Request, projectId: string) {
    if (!dependencies.configured()) return { response: NextResponse.json({ error: 'Sign-in is not configured.' }, { status: 503 }) }
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in to manage your projects.' }, { status: 401 }) }
    if (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin()) {
      return { response: NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 }) }
    }
    if (!projectIdSchema.safeParse(projectId).success) return { response: NextResponse.json({ error: 'Project not found.' }, { status: 404 }) }
    return { user }
  }

  return {
    async PATCH(request: Request, projectId: string) {
      try {
        const auth = await authorize(request, projectId)
        if (auth.response) return auth.response
        let body: unknown
        try { body = await request.json() } catch { body = null }
        const parsed = projectSchema.safeParse(body)
        if (!parsed.success) return NextResponse.json({ error: 'Enter a project name of up to 100 characters and a description of up to 300 characters.' }, { status: 400 })
        const project = dependencies.store().update(auth.user.id, projectId, parsed.data)
        if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
        return NextResponse.json({ project }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        console.error('Unable to update project:', error)
        return NextResponse.json({ error: 'Unable to update your project. Please try again.' }, { status: 500 })
      }
    },
    async DELETE(request: Request, projectId: string) {
      try {
        const auth = await authorize(request, projectId)
        if (auth.response) return auth.response
        // The landing zone project goes away with its repository link, which an organization owner removes on the organization page.
        if (dependencies.store().isLandingZone?.(projectId)) return NextResponse.json({ error: 'The landing zone is removed by unlinking its repository on the organization page.' }, { status: 409 })
        if (!dependencies.store().delete(auth.user.id, projectId)) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
        return NextResponse.json({ deleted: true }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        console.error('Unable to delete project:', error)
        return NextResponse.json({ error: 'Unable to delete your project. Please try again.' }, { status: 500 })
      }
    },
  }
}

const roleSchema = z.enum(['admin', 'developer'])
const noStore = { 'Cache-Control': 'no-store' }

interface MemberRepository {
  role(userId: string, projectId: string): 'admin' | 'developer' | null
  members(projectId: string): Array<{ userId: string; displayName: string; role: 'admin' | 'developer'; owner: boolean; addedAt: string }>
  createInvite(projectId: string, role: 'admin' | 'developer', createdBy: string): { token: string; expiresAt: string }
  setMemberRole(projectId: string, userId: string, role: 'admin' | 'developer'): boolean
  removeMember(projectId: string, userId: string): boolean
  previewInvite(token: string): { projectName: string; role: 'admin' | 'developer' } | undefined
  acceptInvite(userId: string, displayName: string, token: string): { projectId: string; role: 'admin' | 'developer' } | 'invalid' | 'already-member'
  previewOrganizationInvite?(token: string): { organizationName: string; role: 'owner' | 'admin' | 'member' } | undefined
  acceptOrganizationInvite?(userId: string, displayName: string, token: string): { organizationId: string; role: 'owner' | 'admin' | 'member' } | 'invalid' | 'already-member'
}

export function createMemberHandlers(dependencies: {
  configured: () => boolean
  identity: () => Promise<{ id: string; name?: string | null } | null>
  store: () => MemberRepository
  origin: () => string | undefined
}) {
  async function authorize(request: Request, write: boolean) {
    if (!dependencies.configured()) return { response: NextResponse.json({ error: 'Sign-in is not configured.' }, { status: 503 }) }
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in first.' }, { status: 401 }) }
    if (write && (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin())) {
      return { response: NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 }) }
    }
    return { user }
  }
  const notFound = () => NextResponse.json({ error: 'Project not found.' }, { status: 404 })
  const adminOnly = () => NextResponse.json({ error: 'Only project admins can do this.' }, { status: 403 })
  const bodyOf = async (request: Request) => { try { return await request.json() } catch { return null } }

  return {
    async GET(request: Request, projectId: string) {
      const auth = await authorize(request, false)
      if (auth.response) return auth.response
      const store = dependencies.store()
      const role = projectIdSchema.safeParse(projectId).success ? store.role(auth.user.id, projectId) : null
      if (!role) return notFound()
      return NextResponse.json({ role, userId: auth.user.id, members: store.members(projectId) }, { headers: noStore })
    },
    async POST(request: Request, projectId: string) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      const store = dependencies.store()
      const role = projectIdSchema.safeParse(projectId).success ? store.role(auth.user.id, projectId) : null
      if (!role) return notFound()
      if (role !== 'admin') return adminOnly()
      const parsed = z.object({ role: roleSchema }).strict().safeParse(await bodyOf(request))
      if (!parsed.success) return NextResponse.json({ error: 'Choose a role for the invitation.' }, { status: 400 })
      const invite = store.createInvite(projectId, parsed.data.role, auth.user.id)
      return NextResponse.json({ path: `/join/${invite.token}`, expiresAt: invite.expiresAt, role: parsed.data.role }, { status: 201, headers: noStore })
    },
    async PATCH(request: Request, projectId: string) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      const store = dependencies.store()
      const role = projectIdSchema.safeParse(projectId).success ? store.role(auth.user.id, projectId) : null
      if (!role) return notFound()
      if (role !== 'admin') return adminOnly()
      const parsed = z.object({ userId: z.string().min(1).max(200), role: roleSchema }).strict().safeParse(await bodyOf(request))
      if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
      if (store.members(projectId).find(member => member.userId === parsed.data.userId)?.owner) {
        return NextResponse.json({ error: 'The project owner is always an admin.' }, { status: 409 })
      }
      if (!store.setMemberRole(projectId, parsed.data.userId, parsed.data.role)) return NextResponse.json({ error: 'Member not found.' }, { status: 404 })
      return NextResponse.json({ members: store.members(projectId) }, { headers: noStore })
    },
    async DELETE(request: Request, projectId: string) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      const store = dependencies.store()
      const role = projectIdSchema.safeParse(projectId).success ? store.role(auth.user.id, projectId) : null
      if (!role) return notFound()
      const parsed = z.object({ userId: z.string().min(1).max(200) }).strict().safeParse(await bodyOf(request))
      if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
      if (parsed.data.userId !== auth.user.id && role !== 'admin') return adminOnly()
      if (store.members(projectId).find(member => member.userId === parsed.data.userId)?.owner) {
        return NextResponse.json({ error: 'The project owner cannot be removed. Delete the project instead.' }, { status: 409 })
      }
      if (!store.removeMember(projectId, parsed.data.userId)) return NextResponse.json({ error: 'Member not found.' }, { status: 404 })
      return NextResponse.json({ members: store.members(projectId) }, { headers: noStore })
    },
    async preview(request: Request, token: string) {
      const auth = await authorize(request, false)
      if (auth.response) return auth.response
      const valid = /^[A-Za-z0-9_-]{20,80}$/.test(token)
      const invite = valid ? dependencies.store().previewInvite(token) : undefined
      if (invite) return NextResponse.json({ kind: 'project', ...invite }, { headers: noStore })
      const organization = valid ? dependencies.store().previewOrganizationInvite?.(token) : undefined
      if (!organization) return NextResponse.json({ error: 'This invitation is invalid, expired or already used.' }, { status: 404 })
      return NextResponse.json({ kind: 'organization', ...organization }, { headers: noStore })
    },
    async accept(request: Request) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      const parsed = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,80}$/) }).strict().safeParse(await bodyOf(request))
      if (!parsed.success) return NextResponse.json({ error: 'This invitation is invalid, expired or already used.' }, { status: 404 })
      const store = dependencies.store()
      const result = store.acceptInvite(auth.user.id, auth.user.name || 'Project member', parsed.data.token)
      if (result === 'invalid' && store.acceptOrganizationInvite) {
        const joined = store.acceptOrganizationInvite(auth.user.id, auth.user.name || 'Organization member', parsed.data.token)
        if (joined === 'already-member') return NextResponse.json({ error: 'You are already a member of this organization.' }, { status: 409 })
        if (joined !== 'invalid') return NextResponse.json(joined, { headers: noStore })
      }
      if (result === 'invalid') return NextResponse.json({ error: 'This invitation is invalid, expired or already used.' }, { status: 404 })
      if (result === 'already-member') return NextResponse.json({ error: 'You already have access to this project.' }, { status: 409 })
      return NextResponse.json(result, { headers: noStore })
    },
  }
}
