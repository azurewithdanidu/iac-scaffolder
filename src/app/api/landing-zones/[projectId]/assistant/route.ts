import { getCurrentIdentity } from '@/lib/auth'
import { landingZoneAssistant } from '@/lib/landing-zone/handlers'
import { rateLimited } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'
export const maxDuration = 180

type Context = { params: { projectId: string } }

// Providers, consent and revoking use the project assistant API (/api/ai/assistant); this asks for parameter changes.
export const POST = (request: Request, { params }: Context) => rateLimited('landing-zone-assistant', 10, 60_000, getCurrentIdentity, (req: Request) => landingZoneAssistant(req, params.projectId))(request)
