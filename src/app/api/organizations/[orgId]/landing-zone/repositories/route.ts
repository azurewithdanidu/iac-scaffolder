import { landingZoneHandlers } from '@/lib/landing-zone/handlers'

export const dynamic = 'force-dynamic'

type Context = { params: { orgId: string } }

export const GET = (request: Request, { params }: Context) => landingZoneHandlers.organizationRepositories(request, params.orgId)
