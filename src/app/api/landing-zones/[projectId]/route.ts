import { landingZoneHandlers } from '@/lib/landing-zone/handlers'

export const dynamic = 'force-dynamic'

type Context = { params: { projectId: string } }

export const GET = (request: Request, { params }: Context) => landingZoneHandlers.read(request, params.projectId)
export const PUT = (request: Request, { params }: Context) => landingZoneHandlers.save(request, params.projectId)
