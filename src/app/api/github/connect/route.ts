import { NextResponse } from 'next/server'
import { getCurrentIdentity } from '@/lib/auth'
import { getGitHubConfig } from '@/lib/github/config'
import { beginGitHubAuthorization } from '@/lib/github/oauth'

export async function POST(request: Request) {
  const user = await getCurrentIdentity()
  if (!user) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 })
  const config = getGitHubConfig()
  if (!config) return NextResponse.json({ error: 'GitHub App is not configured.' }, { status: 503 })
  if (request.headers.get('origin') !== config.origin) {
    return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 })
  }
  const returnTo = new URL(request.url).searchParams.get('returnTo') ?? 'projects'
  if (returnTo !== 'profile' && returnTo !== 'projects') {
    return NextResponse.json({ error: 'Invalid return destination.' }, { status: 400 })
  }
  try {
    const { url, cookie } = await beginGitHubAuthorization(config, user.id, returnTo)
    const response = NextResponse.json({ url }, { headers: { 'Cache-Control': 'no-store' } })
    response.cookies.set('github_connect', cookie, {
      httpOnly: true, secure: config.origin.startsWith('https:'), sameSite: 'lax',
      path: '/api/github', maxAge: 600,
    })
    return response
  } catch (error) {
    console.error('Unable to initiate GitHub authorization:', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json({ error: 'Unable to start GitHub authorization.' }, { status: 500 })
  }
}
