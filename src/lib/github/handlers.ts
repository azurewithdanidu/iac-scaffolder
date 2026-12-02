import { getCurrentIdentity } from '../auth'
import { createGitHubHandlers } from './api'
import { GitHubClient } from './client'
import { getGitHubConfig } from './config'
import { getGitHubStore } from './store'

export const githubHandlers = createGitHubHandlers({
  identity: getCurrentIdentity,
  config: getGitHubConfig,
  store: getGitHubStore,
  client: token => new GitHubClient(token),
})
