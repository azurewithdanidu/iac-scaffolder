import { getCurrentIdentity } from '@/lib/auth'
import { createAssistantHandlers } from '@/lib/ai/assistant/api'
import { runClaudeAssistant, runCopilotAssistant } from '@/lib/ai/assistant/providers'
import { getAiStore } from '@/lib/ai/store'
import { getVault } from '@/lib/ai/vault'
import { getAvmCatalog } from '@/lib/avm/catalog'
import { GitHubClient } from '@/lib/github/client'
import { getGitHubConfig } from '@/lib/github/config'
import { getGitHubStore } from '@/lib/github/store'
import { rateLimited } from '@/lib/rate-limit'
import { getProjectStore } from '@/lib/project-store'

export const dynamic = 'force-dynamic'
export const maxDuration = 180

const handlers = createAssistantHandlers({
  identity: getCurrentIdentity,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
  ownsProject: (userId, projectId) => getProjectStore().role(userId, projectId) !== null,
  store: getAiStore,
  vault: getVault,
  githubConfig: getGitHubConfig,
  githubStore: getGitHubStore,
  githubClient: token => new GitHubClient(token),
  catalog: getAvmCatalog,
  runClaude: (key, run) => runClaudeAssistant(key, run),
  runCopilot: runCopilotAssistant,
})

export const GET = handlers.GET
export const POST = rateLimited('assistant', 10, 60_000, getCurrentIdentity, handlers.POST)
