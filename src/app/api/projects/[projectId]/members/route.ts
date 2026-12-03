import { getAuthOptions, getCurrentIdentity } from '@/lib/auth'
import { createMemberHandlers } from '@/lib/project-api'
import { getProjectStore } from '@/lib/project-store'

export const dynamic = 'force-dynamic'

const handlers = createMemberHandlers({
  configured: () => getAuthOptions() !== null,
  identity: getCurrentIdentity,
  store: getProjectStore,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
})
type Context = { params: { projectId: string } }

export const GET = (request: Request, { params }: Context) => handlers.GET(request, params.projectId)
export const POST = (request: Request, { params }: Context) => handlers.POST(request, params.projectId)
export const PATCH = (request: Request, { params }: Context) => handlers.PATCH(request, params.projectId)
export const DELETE = (request: Request, { params }: Context) => handlers.DELETE(request, params.projectId)
