import { landingZoneHandlers } from '@/lib/landing-zone/handlers'

export const dynamic = 'force-dynamic'

type Context = { params: { projectId: string } }

export const GET = (request: Request, { params }: Context) => landingZoneHandlers.pulls(request, params.projectId)
export const POST = (request: Request, { params }: Context) => landingZoneHandlers.pulls(request, params.projectId)
