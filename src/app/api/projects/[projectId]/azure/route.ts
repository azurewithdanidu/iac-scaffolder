import { getAuthOptions, getCurrentIdentity } from '@/lib/auth'
import { createAzureEnvironmentHandlers, getAzureEnvironmentStore } from '@/lib/azure/environment'
import { getProjectStore } from '@/lib/project-store'

export const dynamic = 'force-dynamic'

const handlers = createAzureEnvironmentHandlers({
  configured: () => getAuthOptions() !== null,
  identity: getCurrentIdentity,
  role: (userId, projectId) => getProjectStore().role(userId, projectId),
  store: getAzureEnvironmentStore,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
})
type Context = { params: { projectId: string } }

export const GET = (request: Request, { params }: Context) => handlers.GET(request, params.projectId)
export const PUT = (request: Request, { params }: Context) => handlers.PUT(request, params.projectId)
export const POST = (request: Request, { params }: Context) => handlers.POST(request, params.projectId)
export const DELETE = (request: Request, { params }: Context) => handlers.DELETE(request, params.projectId)
