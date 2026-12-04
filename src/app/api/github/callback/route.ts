import { NextRequest, NextResponse } from 'next/server'
import { getCurrentIdentity } from '@/lib/auth'
import { GitHubClient } from '@/lib/github/client'
import { getGitHubConfig } from '@/lib/github/config'
import { exchangeGitHubCode, verifyGitHubState } from '@/lib/github/oauth'
import { getGitHubStore } from '@/lib/github/store'

export async function GET(request: NextRequest) {
  const config = getGitHubConfig()
  if (!config) return NextResponse.json({ error: 'GitHub App is not configured.' }, { status: 503 })
  const origin = config.origin

  function redirect(result: string, returnTo: 'profile' | 'projects' = 'projects') {
    const path = result === 'session-expired' ? '/sign-in?expired=1' : `/${returnTo}?github=${result}`
    const response = NextResponse.redirect(new URL(path, origin))
    response.headers.set('Cache-Control', 'no-store')
    response.headers.set('Referrer-Policy', 'no-referrer')
    response.cookies.set('github_connect', '', { httpOnly: true, path: '/api/github', maxAge: 0, sameSite: 'lax', secure: origin.startsWith('https:') })
    return response
  }

  const user = await getCurrentIdentity()
  if (!user) return redirect('session-expired')
  const states = request.nextUrl.searchParams.getAll('state')
  const codes = request.nextUrl.searchParams.getAll('code')
  const cookie = request.cookies.get('github_connect')?.value
  if (states.length !== 1 || !cookie) return redirect('invalid-state')

  let state: Awaited<ReturnType<typeof verifyGitHubState>>
  try {
    state = await verifyGitHubState(config, user.id, states[0], cookie)
  } catch {
    return redirect('invalid-state')
  }
  if (request.nextUrl.searchParams.has('error')) return redirect('cancelled', state.returnTo)
  if (codes.length !== 1 || !codes[0]) return redirect('failed', state.returnTo)
  try {
    const token = await exchangeGitHubCode(config, codes[0], states[0], state.verifier)
    const githubUser = await new GitHubClient(token.accessToken).user()
    await getGitHubStore().saveConnection(user.id, githubUser, token.accessToken, token.expiresIn, config.encryptionSecret)
    return redirect('connected', state.returnTo)
  } catch (error) {
    console.error('GitHub authorization failed:', error instanceof Error ? error.name : 'unknown')
    return redirect('failed', state.returnTo)
  }
}
