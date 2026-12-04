import { getCurrentIdentity } from '@/lib/auth'
import { createClaudeHandlers } from '@/lib/ai/api'
import { listClaudeModels } from '@/lib/ai/claude'
import { getAiStore } from '@/lib/ai/store'
import { getVault } from '@/lib/ai/vault'

export const dynamic = 'force-dynamic'

const handlers = createClaudeHandlers({
  identity: getCurrentIdentity,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
  vault: getVault,
  store: getAiStore,
  models: listClaudeModels,
})

export const GET = handlers.GET
export const POST = handlers.POST
export const PUT = handlers.PUT
export const DELETE = handlers.DELETE
