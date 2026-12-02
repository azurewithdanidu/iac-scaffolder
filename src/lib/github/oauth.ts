import { generators, Issuer } from 'openid-client'
import { decode, encode } from 'next-auth/jwt'
import { timingSafeEqual } from 'crypto'
import { z } from 'zod'
import type { GitHubConfig } from './config'

const stateSchema = z.object({
  userId: z.string().min(1),
  state: z.string().min(1),
  verifier: z.string().min(43),
  returnTo: z.enum(['profile', 'projects']).default('projects'),
})

function client(config: GitHubConfig) {
  const github = new Issuer({
    issuer: 'https://github.com',
    authorization_endpoint: 'https://github.com/login/oauth/authorize',
    token_endpoint: 'https://github.com/login/oauth/access_token',
  })
  return new github.Client({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    token_endpoint_auth_method: 'client_secret_post',
  })
}

export async function beginGitHubAuthorization(config: GitHubConfig, userId: string, returnTo: 'profile' | 'projects' = 'projects') {
  const state = generators.state()
  const verifier = generators.codeVerifier()
  const cookie = await encode({ secret: config.encryptionSecret, maxAge: 600, token: { userId, state, verifier, returnTo } })
  const url = client(config).authorizationUrl({
    redirect_uri: config.callbackUrl,
    state,
    code_challenge: generators.codeChallenge(verifier),
    code_challenge_method: 'S256',
    scope: 'offline_access',
  })
  return { url, cookie }
}

export async function verifyGitHubState(config: GitHubConfig, userId: string, state: string, cookie: string) {
  const decoded = await decode({ secret: config.encryptionSecret, token: cookie })
  const result = stateSchema.safeParse(decoded)
  if (!result.success || result.data.userId !== userId) throw new Error('Invalid GitHub authorization state')
  const expected = Buffer.from(result.data.state)
  const actual = Buffer.from(state)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new Error('Invalid GitHub authorization state')
  return { verifier: result.data.verifier, returnTo: result.data.returnTo }
}

export async function exchangeGitHubCode(config: GitHubConfig, code: string, state: string, verifier: string) {
  const tokens = await client(config).oauthCallback(config.callbackUrl, { code, state }, { state, code_verifier: verifier })
  if (!tokens.access_token || typeof tokens.expires_in !== 'number' || !Number.isInteger(tokens.expires_in) || tokens.expires_in <= 0 || tokens.expires_in > 28800) {
    throw new Error('GitHub did not return an expiring access token')
  }
  return { accessToken: tokens.access_token, expiresIn: tokens.expires_in }
}
