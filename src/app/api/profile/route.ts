import { getAuthOptions, getCurrentIdentity } from '@/lib/auth'
import { createProfileHandlers } from '@/lib/profile-api'
import { getProfileStore } from '@/lib/profile-store'

export const dynamic = 'force-dynamic'

const handlers = createProfileHandlers({
  configured: () => getAuthOptions() !== null,
  identity: getCurrentIdentity,
  store: getProfileStore,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
})

export const GET = handlers.GET
export const PUT = handlers.PUT
