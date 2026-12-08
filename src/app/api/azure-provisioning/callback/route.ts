import { provisioningHandlers } from '@/lib/pipelines/handlers'

export const dynamic = 'force-dynamic'

export const GET = (request: Request) => provisioningHandlers.callback(request)
