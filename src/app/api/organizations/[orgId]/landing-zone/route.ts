import { landingZoneHandlers } from '@/lib/landing-zone/handlers'

export const dynamic = 'force-dynamic'

type Context = { params: { orgId: string } }

export const GET = (request: Request, { params }: Context) => landingZoneHandlers.organizationStatus(request, params.orgId)
export const PUT = (request: Request, { params }: Context) => landingZoneHandlers.organizationLink(request, params.orgId)
export const DELETE = (request: Request, { params }: Context) => landingZoneHandlers.organizationUnlink(request, params.orgId)
