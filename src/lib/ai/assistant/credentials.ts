import { ClaudeError } from '../claude'
import type { GitHubClient } from '../../github/client'
import type { GitHubConfig } from '../../github/config'
import type { GitHubStore } from '../../github/store'
import type { AiProvider, AiStore } from '../store'
import type { SecretVault } from '../vault'

// What a person's connected providers can do for the assistants (the design assistant and the landing zone assistant): which are
// ready, and the key or token and default model to run a request with.
export function createProviderAccess(deps: {
  store: () => AiStore
  vault: () => SecretVault | null
  githubConfig: () => GitHubConfig | null
  githubStore: () => GitHubStore
  githubClient: (token: string) => GitHubClient
}) {
  async function providerStatus(userId: string) {
    const store = deps.store()
    const claude = store.get(userId)
    const copilot = store.getCopilot(userId)
    const config = deps.githubConfig()
    const github = config && copilot ? await deps.githubStore().getConnection(userId, config.encryptionSecret) : null
    const copilotLinked = !!copilot && !!github?.accessToken && github.githubId === copilot.githubId
    return {
      claude: {
        available: !!deps.vault() && !!claude?.defaultModel,
        model: claude?.defaultModel ?? null,
        reason: !claude ? 'Connect Claude in your profile.' : !deps.vault() ? 'Secure storage for Claude keys is not configured.' : !claude.defaultModel ? 'Choose a default Claude model in your profile.' : null,
      },
      copilot: {
        available: copilotLinked && !!copilot?.defaultModel,
        model: copilot?.defaultModel ?? null,
        reason: !copilot ? 'Connect Copilot in your profile.' : !copilotLinked ? 'Reconnect GitHub and Copilot in your profile.' : !copilot.defaultModel ? 'Choose a default Copilot model in your profile.' : null,
      },
    }
  }

  async function credential(userId: string, name: AiProvider): Promise<{ secret: string; model: string }> {
    const store = deps.store()
    if (name === 'claude') {
      const connection = store.get(userId)
      const vault = deps.vault()
      if (!connection?.defaultModel || !vault) throw new ClaudeError(409, 'Connect Claude and choose a default model in your profile.')
      return { secret: await vault.get(connection.secretName), model: connection.defaultModel }
    }
    const copilot = store.getCopilot(userId)
    const config = deps.githubConfig()
    const github = config ? await deps.githubStore().getConnection(userId, config.encryptionSecret) : null
    if (!copilot?.defaultModel || !github?.accessToken || github.githubId !== copilot.githubId) {
      throw new ClaudeError(409, 'Connect GitHub and Copilot and choose a default model in your profile.')
    }
    const user = await deps.githubClient(github.accessToken).user()
    if (user.id !== github.githubId) throw new ClaudeError(409, 'GitHub account changed. Reconnect GitHub and Copilot.')
    return { secret: github.accessToken, model: copilot.defaultModel }
  }

  return { providerStatus, credential }
}
