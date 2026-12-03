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

export const GET = (request: Request) => handlers.preview(request, new URL(request.url).searchParams.get('token') ?? '')
export const POST = (request: Request) => handlers.accept(request)
