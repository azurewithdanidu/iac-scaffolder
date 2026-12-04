import { getAuthOptions, getCurrentIdentity } from '@/lib/auth'
import { createOrganizationHandlers } from '@/lib/organization-api'
import { getProjectStore } from '@/lib/project-store'

export const dynamic = 'force-dynamic'

const handlers = createOrganizationHandlers({
  configured: () => getAuthOptions() !== null,
  identity: getCurrentIdentity,
  store: getProjectStore,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
})
type Context = { params: { orgId: string } }

export const POST = (request: Request, { params }: Context) => handlers.invite(request, params.orgId)
export const PATCH = (request: Request, { params }: Context) => handlers.setRole(request, params.orgId)
export const DELETE = (request: Request, { params }: Context) => handlers.removeMember(request, params.orgId)
