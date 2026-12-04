import { DefaultAzureCredential } from '@azure/identity'
import { SecretClient } from '@azure/keyvault-secrets'

export interface SecretVault {
  set(name: string, value: string): Promise<void>
  get(name: string): Promise<string>
  delete(name: string): Promise<void>
}

export function getVault(): SecretVault | null {
  const value = process.env.AZURE_KEY_VAULT_URL
  if (!value) return null
  let url: URL
  try { url = new URL(value) } catch { return null }
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.vault\.azure\.net$/i.test(url.hostname) ||
      url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) return null
  const client = new SecretClient(url.origin, new DefaultAzureCredential())
  return {
    async set(name, secret) { await client.setSecret(name, secret) },
    async get(name) {
      const secret = await client.getSecret(name)
      if (!secret.value) throw new Error('Vault secret has no value')
      return secret.value
    },
    async delete(name) {
      try {
        await client.beginDeleteSecret(name)
      } catch (error) {
        if (!(error && typeof error === 'object' && 'statusCode' in error && error.statusCode === 404)) throw error
      }
    },
  }
}
