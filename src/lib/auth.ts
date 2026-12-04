import { createHash } from 'crypto'
import { getServerSession } from 'next-auth'
import type { NextAuthOptions, Profile } from 'next-auth'
import type { OAuthConfig } from 'next-auth/providers/oauth'

interface ExternalIdClaims extends Profile {
  sub: string
  tid: string
  name?: string
  email?: string
}

export function getAuthOptions(): NextAuthOptions | null {
  const tenant = process.env.ENTRA_EXTERNAL_TENANT_SUBDOMAIN
  const tenantId = process.env.ENTRA_EXTERNAL_TENANT_ID?.toLowerCase()
  const clientId = process.env.ENTRA_EXTERNAL_CLIENT_ID
  const clientSecret = process.env.ENTRA_EXTERNAL_CLIENT_SECRET
  const secret = process.env.NEXTAUTH_SECRET
  const appUrl = process.env.NEXTAUTH_URL
  const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

  if (!tenant || !/^[a-z0-9-]+$/i.test(tenant) || !tenantId || !guid.test(tenantId) ||
      !clientId || !guid.test(clientId) || !clientSecret || !secret || secret.length < 32 || !appUrl) {
    return null
  }

  try {
    const url = new URL(appUrl)
    if (url.pathname !== '/' || url.search || url.hash ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) {
      return null
    }
  } catch {
    return null
  }

  const provider: OAuthConfig<ExternalIdClaims> = {
    id: 'entra-external-id',
    name: 'Microsoft Entra External ID',
    type: 'oauth',
    wellKnown: `https://${tenant}.ciamlogin.com/${tenantId}/v2.0/.well-known/openid-configuration`,
    authorization: { params: { scope: 'openid profile email' } },
    clientId,
    clientSecret,
    idToken: true,
    checks: ['pkce', 'state', 'nonce'],
    profile(claims) {
      return {
        id: createHash('sha256').update(`${tenantId}:${claims.sub}`).digest('hex'),
        name: claims.name || null,
        email: claims.email || null,
        image: null,
      }
    },
  }

  return {
    secret,
    providers: [provider],
    pages: { error: '/sign-in' },
    session: { strategy: 'jwt', maxAge: 8 * 60 * 60 },
    callbacks: {
      async signIn({ profile }) {
        const claims = profile as ExternalIdClaims | undefined
        return typeof claims?.sub === 'string' && claims.sub.length > 0 &&
          typeof claims.tid === 'string' && claims.tid.toLowerCase() === tenantId
      },
      async jwt({ token, user }) {
        if (user) token.profileId = user.id
        return token
      },
      async session({ session, token }) {
        if (session.user && typeof token.profileId === 'string') {
          session.user.id = token.profileId
        }
        return session
      },
    },
  }
}

export async function getCurrentIdentity() {
  const options = getAuthOptions()
  if (!options) return null
  const session = await getServerSession(options)
  return session?.user?.id ? { id: session.user.id, name: session.user.name } : null
}
