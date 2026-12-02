import { getAuthOptions } from '../auth'

export interface GitHubConfig {
  slug: string
  clientId: string
  clientSecret: string
  encryptionSecret: string
  origin: string
  callbackUrl: string
}

export function getGitHubConfig(): GitHubConfig | null {
  const slug = process.env.GITHUB_APP_SLUG
  const clientId = process.env.GITHUB_APP_CLIENT_ID
  const clientSecret = process.env.GITHUB_APP_CLIENT_SECRET
  const encryptionSecret = process.env.GITHUB_TOKEN_ENCRYPTION_SECRET
  const appUrl = process.env.NEXTAUTH_URL
  if (!getAuthOptions() || !slug || !/^[a-z0-9-]+$/.test(slug) || !clientId || !clientSecret ||
      !encryptionSecret || encryptionSecret.length < 32 || !appUrl) return null
  const origin = new URL(appUrl).origin
  return { slug, clientId, clientSecret, encryptionSecret, origin, callbackUrl: `${origin}/api/github/callback` }
}
