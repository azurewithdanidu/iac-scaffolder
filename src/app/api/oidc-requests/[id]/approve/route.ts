import { oidcRequestHandlers } from '@/lib/pipelines/handlers'

export const dynamic = 'force-dynamic'

type Context = { params: { id: string } }

export const POST = (request: Request, { params }: Context) => oidcRequestHandlers.approve(request, params.id)
