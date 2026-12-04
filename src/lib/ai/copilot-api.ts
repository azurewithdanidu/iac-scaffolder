import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { AiStore } from './store'
import type { ClaudeModel } from './claude'
import type { GitHubStore } from '../github/store'
import type { GitHubConfig } from '../github/config'
import type { GitHubClient } from '../github/client'

const noCache = { 'Cache-Control': 'no-store' }
const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('connect') }).strict(),
  z.object({ action: z.literal('test') }).strict(),
  z.object({ action: z.literal('select'), model: z.string().min(1).max(200) }).strict(),
])

export function createCopilotHandlers(deps: {
  identity: () => Promise<{ id: string } | null>
  origin: () => string | undefined
  config: () => GitHubConfig | null
  githubStore: () => GitHubStore
  githubClient: (token: string) => GitHubClient
  store: () => AiStore
  models: (token: string) => Promise<ClaudeModel[]>
}) {
  async function authorize(request?: Request) {
    const user = await deps.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in first.' }, { status: 401, headers: noCache }) }
    if (request && (!deps.origin() || request.headers.get('origin') !== deps.origin())) {
      return { response: NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403, headers: noCache }) }
    }
    return { user }
  }

  function failure(error: unknown) {
    console.error('Copilot connection request failed:', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json({ error: 'Unable to verify Copilot. Check your GitHub connection, Copilot subscription and organization policies, then try again.' }, { status: 502, headers: noCache })
  }

  return {
    async GET() {
      try {
        const auth = await authorize()
        if (auth.response) return auth.response
        const config = deps.config()
        const saved = deps.store().getCopilot(auth.user.id)
        const github = config ? await deps.githubStore().getConnection(auth.user.id, config.encryptionSecret) : null
        return NextResponse.json({
          configured: !!config,
          connected: !!saved && !!github?.accessToken && saved.githubId === github.githubId,
          needsReconnect: !!saved && (!github?.accessToken || saved.githubId !== github.githubId),
          githubConnected: !!github?.accessToken,
          defaultModel: saved?.defaultModel ?? null,
        }, { headers: noCache })
      } catch (error) { return failure(error) }
    },
    async POST(request: Request) {
      try {
        const auth = await authorize(request)
        if (auth.response) return auth.response
        const config = deps.config()
        if (!config) return NextResponse.json({ error: 'GitHub App is not configured.' }, { status: 503, headers: noCache })
        let body: unknown
        try { body = await request.json() } catch { body = null }
        const parsed = actionSchema.safeParse(body)
        if (!parsed.success) return NextResponse.json({ error: 'Invalid Copilot request.' }, { status: 400, headers: noCache })
        const github = await deps.githubStore().getConnection(auth.user.id, config.encryptionSecret)
        if (!github?.accessToken) return NextResponse.json({ error: 'Connect or reconnect GitHub first.' }, { status: 409, headers: noCache })
        const githubUser = await deps.githubClient(github.accessToken).user()
        if (githubUser.id !== github.githubId) return NextResponse.json({ error: 'GitHub account changed. Reconnect GitHub.' }, { status: 409, headers: noCache })
        const saved = deps.store().getCopilot(auth.user.id)
        if (parsed.data.action !== 'connect' && (!saved || saved.githubId !== github.githubId)) {
          return NextResponse.json({ error: 'Connect Copilot to this GitHub account first.' }, { status: 409, headers: noCache })
        }
        const models = await deps.models(github.accessToken)
        if (models.length === 0) return NextResponse.json({ error: 'Copilot did not return any available models for this account.' }, { status: 403, headers: noCache })
        if (parsed.data.action === 'connect') {
          deps.store().connectCopilot(auth.user.id, github.githubId)
          return NextResponse.json({ connected: true, defaultModel: null, models }, { headers: noCache })
        }
        if (parsed.data.action === 'select') {
          const selected = parsed.data.model
          if (!models.some(model => model.id === selected)) return NextResponse.json({ error: 'This model is not available to your Copilot account.' }, { status: 400, headers: noCache })
          if (!deps.store().setCopilotDefault(auth.user.id, github.githubId, selected)) return NextResponse.json({ error: 'Connection changed. Please try again.' }, { status: 409, headers: noCache })
          return NextResponse.json({ models, defaultModel: selected }, { headers: noCache })
        }
        return NextResponse.json({ models, defaultModel: saved?.defaultModel ?? null }, { headers: noCache })
      } catch (error) { return failure(error) }
    },
    async DELETE(request: Request) {
      try {
        const auth = await authorize(request)
        if (auth.response) return auth.response
        deps.store().disconnectCopilot(auth.user.id)
        return NextResponse.json({ disconnected: true }, { headers: noCache })
      } catch (error) { return failure(error) }
    },
  }
}
