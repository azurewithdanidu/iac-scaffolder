import { getCurrentIdentity } from '../auth'
import { createInstallationTokens } from '../github/app-auth'
import { GitHubClient } from '../github/client'
import { getGitHubConfig } from '../github/config'
import { getGitHubStore } from '../github/store'
import { getProjectStore } from '../project-store'
import { createProviderAccess } from '../ai/assistant/credentials'
import { runClaudeAssistant, runCopilotAssistant } from '../ai/assistant/providers'
import { getAiStore } from '../ai/store'
import { getVault } from '../ai/vault'
import { submissionEvents } from '../submission-events'
import { createLandingZoneHandlers } from './api'
import { createLandingZoneAssistant } from './assistant'

let installationTokens: ReturnType<typeof createInstallationTokens> | undefined

export const landingZoneHandlers = createLandingZoneHandlers({
  identity: getCurrentIdentity,
  config: getGitHubConfig,
  github: getGitHubStore,
  projects: getProjectStore,
  client: token => new GitHubClient(token),
  events: submissionEvents,
  installationClient: async (installationId, repositoryName) => {
    const app = getGitHubConfig()?.app
    if (!app) return null
    installationTokens ??= createInstallationTokens(app)
    return new GitHubClient(await installationTokens(installationId, repositoryName))
  },
})

export const landingZoneAssistant = createLandingZoneAssistant({
  identity: getCurrentIdentity,
  origin: () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined,
  access: landingZoneHandlers.access,
  store: getAiStore,
  credential: createProviderAccess({ store: getAiStore, vault: getVault, githubConfig: getGitHubConfig, githubStore: getGitHubStore, githubClient: token => new GitHubClient(token) }).credential,
  runClaude: (key, run) => runClaudeAssistant(key, run),
  runCopilot: runCopilotAssistant,
})
