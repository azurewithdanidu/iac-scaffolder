import { pipelineHandlers } from '@/lib/pipelines/handlers'

export const dynamic = 'force-dynamic'

type Context = { params: { id: string } }

export const GET = (request: Request, { params }: Context) => pipelineHandlers.get(request, params.id)
export const PATCH = (request: Request, { params }: Context) => pipelineHandlers.update(request, params.id)
export const DELETE = (request: Request, { params }: Context) => pipelineHandlers.remove(request, params.id)
