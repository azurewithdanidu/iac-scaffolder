import { getCurrentIdentity } from '@/lib/auth'
import { createValidateHandler } from '@/lib/canvas/validate-api'

export const dynamic = 'force-dynamic'
export const POST = createValidateHandler({
  identity: getCurrentIdentity,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
})
