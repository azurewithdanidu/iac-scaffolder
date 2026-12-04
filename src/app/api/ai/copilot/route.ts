import { getCurrentIdentity } from '@/lib/auth'
import { createCopilotHandlers } from '@/lib/ai/copilot-api'
import { listCopilotModels } from '@/lib/ai/copilot'
import { getAiStore } from '@/lib/ai/store'
import { GitHubClient } from '@/lib/github/client'
import { getGitHubConfig } from '@/lib/github/config'
import { getGitHubStore } from '@/lib/github/store'

export const dynamic = 'force-dynamic'

const handlers = createCopilotHandlers({
  identity: getCurrentIdentity,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
  config: getGitHubConfig,
  githubStore: getGitHubStore,
  githubClient: token => new GitHubClient(token),
  store: getAiStore,
  models: listCopilotModels,
})

export const GET = handlers.GET
export const POST = handlers.POST
export const DELETE = handlers.DELETE
