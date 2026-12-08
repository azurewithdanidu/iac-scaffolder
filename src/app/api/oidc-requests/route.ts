import { oidcRequestHandlers } from '@/lib/pipelines/handlers'

export const dynamic = 'force-dynamic'

export const GET = (request: Request) => oidcRequestHandlers.list(request)
export const POST = (request: Request) => oidcRequestHandlers.create(request)
