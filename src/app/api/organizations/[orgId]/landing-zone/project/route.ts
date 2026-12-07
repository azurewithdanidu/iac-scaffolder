import { landingZoneHandlers } from '@/lib/landing-zone/handlers'

export const dynamic = 'force-dynamic'

type Context = { params: { orgId: string } }

export const POST = (request: Request, { params }: Context) => landingZoneHandlers.createProject(request, params.orgId)
export const DELETE = (request: Request, { params }: Context) => landingZoneHandlers.removeProject(request, params.orgId)
