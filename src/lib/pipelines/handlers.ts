import { getCurrentIdentity } from '../auth'
import { getProvisioningConfig } from '../azure/provisioning'
import { createProvisioningHandlers } from '../azure/provisioning-api'
import { getGitHubConfig } from '../github/config'
import { githubHandlers } from '../github/handlers'
import { getGitHubStore } from '../github/store'
import { getNotificationStore } from '../notifications'
import { getProjectStore } from '../project-store'
import { submissionEvents } from '../submission-events'
import { createPipelineHandlers } from './api'
import { createOidcRequestHandlers } from './requests-api'
import { getPipelineStore } from './store'

const origin = () => process.env.NEXTAUTH_URL ? new URL(process.env.NEXTAUTH_URL).origin : undefined

export const oidcRequestHandlers = createOidcRequestHandlers({
  identity: getCurrentIdentity,
  projects: getProjectStore,
  repositoryOf: projectId => { getProjectStore(); return getGitHubStore().getProjectLink(projectId)?.fullName ?? null },
  store: getPipelineStore,
  notifications: getNotificationStore,
  origin,
  azure: { available: () => getProvisioningConfig() !== null },
})

export const provisioningHandlers = createProvisioningHandlers({
  identity: getCurrentIdentity,
  config: () => getProvisioningConfig(),
  store: getPipelineStore,
  organizationRole: (userId, organizationId) => getProjectStore().organizationRole(userId, organizationId),
  notifications: getNotificationStore,
  origin,
})

export const pipelineHandlers = createPipelineHandlers({
  identity: getCurrentIdentity,
  projects: getProjectStore,
  store: getPipelineStore,
  origin,
  github: {
    config: getGitHubConfig,
    store: () => { getProjectStore(); return getGitHubStore() },
    repository: (userId, projectId, config) => githubHandlers.repositoryContext(userId, projectId, config, 'member'),
  },
  events: submissionEvents,
})
