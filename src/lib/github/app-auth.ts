import { createPrivateKey, createSign, type KeyObject } from 'crypto'
import { GitHubApiError } from './client'

export interface GitHubAppCredentials {
  appId: string
  privateKey: KeyObject
}

const base64Url = (value: Buffer | string) => Buffer.from(value).toString('base64url')

// The private key may be pasted with escaped newlines in an environment variable.
export function parsePrivateKey(value: string | undefined): KeyObject | null {
  if (!value) return null
  try {
    const key = createPrivateKey(value.includes('\\n') ? value.replace(/\\n/g, '\n') : value)
    return key.asymmetricKeyType === 'rsa' ? key : null
  } catch {
    return null
  }
}

export function createAppJwt(credentials: GitHubAppCredentials, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = base64Url(JSON.stringify({ iat: nowSeconds - 60, exp: nowSeconds + 9 * 60, iss: credentials.appId }))
  const signer = createSign('RSA-SHA256')
  signer.update(`${header}.${payload}`)
  return `${header}.${payload}.${signer.sign(credentials.privateKey).toString('base64url')}`
}

// Installation tokens act as the GitHub App, limited to one repository and the permissions CloudBlueprint needs.
export function createInstallationTokens(credentials: GitHubAppCredentials, request: typeof fetch = fetch, now: () => number = Date.now) {
  const cache = new Map<string, { token: string; expires: number }>()
  return async function installationToken(installationId: number, repositoryName: string): Promise<string> {
    const key = `${installationId}/${repositoryName}`
    const cached = cache.get(key)
    if (cached && cached.expires > now() + 60_000) return cached.token
    let response: Response
    try {
      response = await request(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${createAppJwt(credentials, Math.floor(now() / 1000))}`,
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: JSON.stringify({ repositories: [repositoryName], permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' } }),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        cache: 'no-store',
      })
    } catch {
      throw new GitHubApiError(502, 'GitHub could not be reached to authorize the app. Try again.')
    }
    if (response.status === 401) throw new GitHubApiError(502, 'GitHub rejected the app credentials. Check the GitHub App ID and private key.')
    if (response.status === 404) throw new GitHubApiError(403, 'The GitHub App is no longer installed for this repository. Reinstall it, then link the repository again.', 'repository-unavailable')
    if (response.status === 422 || response.status === 403) {
      throw new GitHubApiError(403, 'The GitHub App does not have the permissions CloudBlueprint needs. Grant Contents and Pull requests: read and write, then accept the update on the installation.', 'github-app-permissions')
    }
    const body = await response.json().catch(() => null) as { token?: unknown; expires_at?: unknown } | null
    if (response.status !== 201 || typeof body?.token !== 'string' || typeof body.expires_at !== 'string') {
      throw new GitHubApiError(502, 'GitHub did not issue an access token. Try again.')
    }
    cache.set(key, { token: body.token, expires: Date.parse(body.expires_at) || now() + 30 * 60_000 })
    return body.token
  }
}
