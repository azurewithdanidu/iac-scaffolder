import { provisioningHandlers } from '@/lib/pipelines/handlers'

export const dynamic = 'force-dynamic'

type Context = { params: { id: string } }

export const GET = (request: Request, { params }: Context) => provisioningHandlers.start(request, params.id)
