import { getCurrentIdentity } from '../auth'
import { getAvmCatalog } from '../avm/catalog'
import { createGitHubHandlers } from './api'
import { submissionEvents } from '../submission-events'
import { createInstallationTokens } from './app-auth'
import { GitHubClient } from './client'
import { getGitHubConfig } from './config'
import { getGitHubStore } from './store'

let installationTokens: ReturnType<typeof createInstallationTokens> | undefined

export const githubHandlers = createGitHubHandlers({
  schema: (module, version) => getAvmCatalog().schema(module, version),
  identity: getCurrentIdentity,
  config: getGitHubConfig,
  store: getGitHubStore,
  events: submissionEvents,
  client: token => new GitHubClient(token),
  installationClient: async (installationId, repositoryName) => {
    const app = getGitHubConfig()?.app
    if (!app) return null
    installationTokens ??= createInstallationTokens(app)
    return new GitHubClient(await installationTokens(installationId, repositoryName))
  },
})
