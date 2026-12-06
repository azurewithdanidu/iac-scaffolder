import { getCurrentIdentity } from '@/lib/auth'
import { getAvmCatalog } from '@/lib/avm/catalog'
import { rateLimited } from '@/lib/rate-limit'
import { createValidateHandler } from '@/lib/canvas/validate-api'

export const dynamic = 'force-dynamic'
const handler = createValidateHandler({
  identity: getCurrentIdentity,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
  schema: (module, version) => getAvmCatalog().schema(module, version),
})
export const POST = rateLimited('validate', 30, 60_000, getCurrentIdentity, handler)
