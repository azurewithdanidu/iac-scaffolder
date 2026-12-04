import { randomUUID } from 'crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ClaudeError, type ClaudeModel } from './claude'
import type { AiStore } from './store'
import type { SecretVault } from './vault'

const connectSchema = z.object({ key: z.string().trim().min(1).max(512) }).strict()
const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('test') }).strict(),
  z.object({ action: z.literal('select'), model: z.string().min(1).max(200) }).strict(),
])
const noCache = { 'Cache-Control': 'no-store' }

export function createClaudeHandlers(deps: {
  identity: () => Promise<{ id: string } | null>
  origin: () => string | undefined
  vault: () => SecretVault | null
  store: () => AiStore
  models: (key: string) => Promise<ClaudeModel[]>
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
    if (error instanceof ClaudeError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noCache })
    console.error('Claude connection request failed:', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json({ error: 'Unable to access Claude or secure storage. Check configuration and try again.' }, { status: 502, headers: noCache })
  }

  async function body(request: Request) {
    try { return await request.json() } catch { return null }
  }

  return {
    async GET() {
      try {
        const auth = await authorize()
        if (auth.response) return auth.response
        const configured = !!deps.vault()
        const connection = deps.store().get(auth.user.id)
        return NextResponse.json({ configured, connected: !!connection, defaultModel: connection?.defaultModel ?? null }, { headers: noCache })
      } catch (error) { return failure(error) }
    },
    async POST(request: Request) {
      try {
        const auth = await authorize(request)
        if (auth.response) return auth.response
        const vault = deps.vault()
        if (!vault) return NextResponse.json({ error: 'Secure storage is not configured.' }, { status: 503, headers: noCache })
        if (deps.store().get(auth.user.id)) return NextResponse.json({ error: 'Disconnect the existing Claude connection before replacing it.' }, { status: 409, headers: noCache })
        const parsed = connectSchema.safeParse(await body(request))
        if (!parsed.success) return NextResponse.json({ error: 'Enter a valid Claude API key.' }, { status: 400, headers: noCache })
        const models = await deps.models(parsed.data.key)
        const secretName = `cloudblueprint-claude-${randomUUID()}`
        await vault.set(secretName, parsed.data.key)
        try {
          deps.store().create(auth.user.id, secretName)
        } catch (error) {
          try { await vault.delete(secretName) } catch (cleanupError) {
            console.error('Unable to remove unused Claude vault secret:', cleanupError instanceof Error ? cleanupError.name : 'unknown')
          }
          throw error
        }
        return NextResponse.json({ connected: true, defaultModel: null, models }, { headers: noCache })
      } catch (error) { return failure(error) }
    },
    async PUT(request: Request) {
      try {
        const auth = await authorize(request)
        if (auth.response) return auth.response
        const vault = deps.vault()
        if (!vault) return NextResponse.json({ error: 'Secure storage is not configured.' }, { status: 503, headers: noCache })
        const parsed = actionSchema.safeParse(await body(request))
        if (!parsed.success) return NextResponse.json({ error: 'Invalid Claude connection request.' }, { status: 400, headers: noCache })
        const connection = deps.store().get(auth.user.id)
        if (!connection) return NextResponse.json({ error: 'Connect Claude first.' }, { status: 409, headers: noCache })
        const models = await deps.models(await vault.get(connection.secretName))
        if (parsed.data.action === 'select') {
          const selectedModel = parsed.data.model
          if (!models.some(model => model.id === selectedModel)) return NextResponse.json({ error: 'This model is not available to your Claude account.' }, { status: 400, headers: noCache })
          if (!deps.store().setDefault(auth.user.id, connection.secretName, selectedModel)) return NextResponse.json({ error: 'Connection changed. Please try again.' }, { status: 409, headers: noCache })
          return NextResponse.json({ models, defaultModel: selectedModel }, { headers: noCache })
        }
        return NextResponse.json({ models, defaultModel: connection.defaultModel }, { headers: noCache })
      } catch (error) { return failure(error) }
    },
    async DELETE(request: Request) {
      try {
        const auth = await authorize(request)
        if (auth.response) return auth.response
        const vault = deps.vault()
        if (!vault) return NextResponse.json({ error: 'Secure storage is not configured.' }, { status: 503, headers: noCache })
        const connection = deps.store().get(auth.user.id)
        if (!connection) return NextResponse.json({ error: 'Claude is not connected.' }, { status: 409, headers: noCache })
        await vault.delete(connection.secretName)
        if (!deps.store().remove(auth.user.id, connection.secretName)) return NextResponse.json({ error: 'Connection changed. Please refresh.' }, { status: 409, headers: noCache })
        return NextResponse.json({ disconnected: true }, { headers: noCache })
      } catch (error) { return failure(error) }
    },
  }
}
