import { pipelineHandlers } from '@/lib/pipelines/handlers'

export const dynamic = 'force-dynamic'

export const GET = (request: Request) => pipelineHandlers.list(request)
export const POST = (request: Request) => pipelineHandlers.create(request)
