import { oidcRequestHandlers } from '@/lib/pipelines/handlers'

export const dynamic = 'force-dynamic'

type Context = { params: { id: string } }

export const GET = (request: Request, { params }: Context) => oidcRequestHandlers.get(request, params.id)
