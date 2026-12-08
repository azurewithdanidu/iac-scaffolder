import { pipelineHandlers } from '@/lib/pipelines/handlers'

export const dynamic = 'force-dynamic'

export const GET = (request: Request) => pipelineHandlers.templates(request)
