import { getAuthOptions, getCurrentIdentity } from '@/lib/auth'
import { createProjectHandlers } from '@/lib/project-api'
import { landingZoneHandlers } from '@/lib/landing-zone/handlers'
import { getProjectStore } from '@/lib/project-store'

export const dynamic = 'force-dynamic'

const handlers = createProjectHandlers({
  configured: () => getAuthOptions() !== null,
  identity: getCurrentIdentity,
  store: () => ({ list: (userId: string) => { landingZoneHandlers.ensureForUser(userId); return getProjectStore().listAccessible(userId) }, create: (userId: string, input: { name: string; description: string }, organizationId?: string) => organizationId ? getProjectStore().createIn(userId, organizationId, input) : getProjectStore().create(userId, input) }),
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
})

export const GET = handlers.GET
export const POST = handlers.POST
