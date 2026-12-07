import { getCurrentIdentity } from '../auth'
import { createInstallationTokens } from '../github/app-auth'
import { GitHubClient } from '../github/client'
import { getGitHubConfig } from '../github/config'
import { getGitHubStore } from '../github/store'
import { getProjectStore } from '../project-store'
import { createLandingZoneHandlers } from './api'

let installationTokens: ReturnType<typeof createInstallationTokens> | undefined

export const landingZoneHandlers = createLandingZoneHandlers({
  identity: getCurrentIdentity,
  config: getGitHubConfig,
  github: getGitHubStore,
  projects: getProjectStore,
  client: token => new GitHubClient(token),
  installationClient: async (installationId, repositoryName) => {
    const app = getGitHubConfig()?.app
    if (!app) return null
    installationTokens ??= createInstallationTokens(app)
    return new GitHubClient(await installationTokens(installationId, repositoryName))
  },
})
