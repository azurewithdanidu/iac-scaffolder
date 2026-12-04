import { getAuthOptions, getCurrentIdentity } from '@/lib/auth'
import { createProjectItemHandlers } from '@/lib/project-api'
import { getProjectStore } from '@/lib/project-store'

export const dynamic = 'force-dynamic'

const handlers = createProjectItemHandlers({
  configured: () => getAuthOptions() !== null,
  identity: getCurrentIdentity,
  store: getProjectStore,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
})

export const PATCH = (request: Request, { params }: { params: { projectId: string } }) => handlers.PATCH(request, params.projectId)
export const DELETE = (request: Request, { params }: { params: { projectId: string } }) => handlers.DELETE(request, params.projectId)
