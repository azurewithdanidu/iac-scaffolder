import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { AvmCatalog } from '../../avm/catalog'
import { canvasSchema } from '../../canvas/model'
import type { GitHubClient } from '../../github/client'
import type { GitHubConfig } from '../../github/config'
import type { GitHubStore } from '../../github/store'
import { ClaudeError } from '../claude'
import type { AiProvider, AiStore } from '../store'
import type { SecretVault } from '../vault'
import { applyProposal, canvasForPrompt, proposalSchema, systemPrompt } from './proposal'
import { CopilotAssistantError, type AssistantRun } from './providers'
import { catalogTools } from './tools'

const noCache = { 'Cache-Control': 'no-store' }
const provider = z.enum(['claude', 'copilot'])
const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('consent'), projectId: z.string().uuid(), provider, includeCustomCode: z.boolean() }).strict(),
  z.object({ action: z.literal('revoke'), projectId: z.string().uuid(), provider }).strict(),
  z.object({ action: z.literal('ask'), projectId: z.string().uuid(), provider, prompt: z.string().trim().min(1).max(2000), canvas: canvasSchema }).strict(),
])

export function createAssistantHandlers(deps: {
  identity: () => Promise<{ id: string } | null>
  origin: () => string | undefined
  ownsProject: (userId: string, projectId: string) => boolean
  store: () => AiStore
  vault: () => SecretVault | null
  githubConfig: () => GitHubConfig | null
  githubStore: () => GitHubStore
  githubClient: (token: string) => GitHubClient
  catalog: () => AvmCatalog
  runClaude: (key: string, run: AssistantRun) => Promise<unknown>
  runCopilot: (token: string, run: AssistantRun) => Promise<unknown>
}) {
  const running = new Set<string>()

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

  return {
    async GET(request: Request) {
      const user = await deps.identity()
      if (!user) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401, headers: noCache })
      const projectId = new URL(request.url).searchParams.get('projectId') ?? ''
      if (!z.string().uuid().safeParse(projectId).success || !deps.ownsProject(user.id, projectId)) {
        return NextResponse.json({ error: 'Project not found.' }, { status: 404, headers: noCache })
      }
      try {
        return NextResponse.json({ providers: await providerStatus(user.id), consents: deps.store().getConsents(user.id, projectId) }, { headers: noCache })
      } catch {
        return NextResponse.json({ error: 'Unable to load assistant settings.' }, { status: 502, headers: noCache })
      }
    },
    async POST(request: Request) {
      const user = await deps.identity()
      if (!user) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401, headers: noCache })
      if (!deps.origin() || request.headers.get('origin') !== deps.origin()) {
        return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403, headers: noCache })
      }
      const text = await request.text()
      if (text.length > 2 * 1024 * 1024) return NextResponse.json({ error: 'The design is too large to send.' }, { status: 413, headers: noCache })
      let parsed
      try { parsed = requestSchema.safeParse(JSON.parse(text)) } catch { parsed = null }
      if (!parsed?.success) return NextResponse.json({ error: 'Invalid assistant request.' }, { status: 400, headers: noCache })
      const body = parsed.data
      if (!deps.ownsProject(user.id, body.projectId)) return NextResponse.json({ error: 'Project not found.' }, { status: 404, headers: noCache })
      const store = deps.store()
      if (body.action === 'consent') {
        store.grantConsent(user.id, body.projectId, body.provider, body.includeCustomCode)
        return NextResponse.json({ consents: store.getConsents(user.id, body.projectId) }, { headers: noCache })
      }
      if (body.action === 'revoke') {
        store.revokeConsent(user.id, body.projectId, body.provider)
        return NextResponse.json({ consents: store.getConsents(user.id, body.projectId) }, { headers: noCache })
      }
      const consent = store.getConsents(user.id, body.projectId).find(item => item.provider === body.provider)
      if (!consent) return NextResponse.json({ error: 'Allow this project’s design to be shared with the assistant first.' }, { status: 409, headers: noCache })
      if (running.has(user.id)) return NextResponse.json({ error: 'The assistant is already working on a request. Wait for it to finish.' }, { status: 429, headers: noCache })
      running.add(user.id)
      try {
        const { secret, model } = await credential(user.id, body.provider)
        const catalog = deps.catalog()
        const run: AssistantRun = {
          system: systemPrompt,
          model,
          tools: catalogTools(catalog),
          prompt: `Current canvas (JSON data):\n${JSON.stringify(canvasForPrompt(body.canvas, consent.includeCustomCode))}\n\nUser request:\n${body.prompt}`,
        }
        const raw = body.provider === 'claude' ? await deps.runClaude(secret, run) : await deps.runCopilot(secret, run)
        const proposal = proposalSchema.safeParse(raw)
        if (!proposal.success) return NextResponse.json({ error: 'The assistant returned a response CloudBlueprint could not read. Try again.' }, { status: 502, headers: noCache })
        const applied = await applyProposal(body.canvas, proposal.data.operations, {
          exists: async modulePath => (await catalog.catalog()).some(entry => entry.module === modulePath),
          versions: modulePath => catalog.versions(modulePath),
          schema: (modulePath, version) => catalog.schema(modulePath, version),
        })
        return NextResponse.json({ provider: body.provider, model, summary: proposal.data.summary, results: applied.results, canvas: applied.model }, { headers: noCache })
      } catch (error) {
        if (error instanceof ClaudeError) return NextResponse.json({ error: error.message }, { status: error.status, headers: noCache })
        if (error instanceof CopilotAssistantError) return NextResponse.json({ error: error.message }, { status: 502, headers: noCache })
        console.error('Assistant request failed:', error instanceof Error ? error.name : 'unknown')
        return NextResponse.json({ error: 'The assistant could not complete the request. Check your connection in your profile and try again.' }, { status: 502, headers: noCache })
      } finally {
        running.delete(user.id)
      }
    },
  }
}
