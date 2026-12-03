import { mkdtemp, rm } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { z } from 'zod'
import { ClaudeError } from '../claude'
import { proposeToolName, type AssistantTool } from './tools'

export interface AssistantRun {
  system: string
  prompt: string
  model: string
  tools: AssistantTool[]
}

const maxTurns = 12
const toolOutputLimit = 60000

async function runTool(tools: AssistantTool[], name: string, input: unknown): Promise<{ content: string; error: boolean }> {
  const tool = tools.find(item => item.name === name && item.handler)
  if (!tool?.handler) return { content: `Unknown tool ${name}.`, error: true }
  try {
    const text = JSON.stringify(await tool.handler(input))
    return { content: text.length > toolOutputLimit ? `${text.slice(0, toolOutputLimit)}... (truncated)` : text, error: false }
  } catch {
    return { content: 'The tool failed. Try a different module or version.', error: true }
  }
}

const block = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }).passthrough(),
  z.object({ type: z.literal('tool_use'), id: z.string(), name: z.string(), input: z.unknown() }).passthrough(),
  z.object({ type: z.literal('thinking') }).passthrough(),
  z.object({ type: z.literal('redacted_thinking') }).passthrough(),
])
const messageSchema = z.object({ content: z.array(z.union([block, z.object({ type: z.string() }).passthrough()])), stop_reason: z.string().nullable() })

export async function runClaudeAssistant(key: string, run: AssistantRun, request: typeof fetch = fetch): Promise<unknown> {
  const messages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [{ role: 'user', content: run.prompt }]
  for (let turn = 0; turn < maxTurns; turn++) {
    let response: Response
    try {
      response = await request('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: run.model,
          max_tokens: 8192,
          system: run.system,
          tools: run.tools.map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.schema })),
          messages,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(120000),
        cache: 'no-store',
      })
    } catch {
      throw new ClaudeError(504, 'Claude did not respond in time. Try a smaller request.')
    }
    if (response.status === 401 || response.status === 403) throw new ClaudeError(401, 'Claude rejected the saved API key. Reconnect Claude in your profile.')
    if (response.status === 429) throw new ClaudeError(429, 'Claude is rate limiting requests or your usage limit was reached. Try again later.')
    if (response.status === 404 || response.status === 400) throw new ClaudeError(400, 'Claude could not run this request with your default model. Choose another model in your profile.')
    if (!response.ok) throw new ClaudeError(502, 'Claude could not complete the request. Try again later.')
    const message = messageSchema.parse(await response.json())
    const uses = message.content.filter((item): item is { type: 'tool_use'; id: string; name: string; input: unknown } => item.type === 'tool_use')
    const proposal = uses.find(use => use.name === proposeToolName)
    if (proposal) return proposal.input
    if (!uses.length) {
      const text = message.content.filter((item): item is { type: 'text'; text: string } => item.type === 'text').map(item => item.text).join('\n').trim()
      return { summary: text || 'The assistant did not propose any changes.', operations: [] }
    }
    messages.push({ role: 'assistant', content: message.content })
    const results = []
    for (const use of uses) {
      const result = await runTool(run.tools, use.name, use.input)
      results.push({ type: 'tool_result', tool_use_id: use.id, content: result.content, ...(result.error ? { is_error: true } : {}) })
    }
    messages.push({ role: 'user', content: results })
  }
  throw new ClaudeError(504, 'The assistant used too many steps without proposing changes. Try a more specific request.')
}

export class CopilotAssistantError extends Error {}

export async function runCopilotAssistant(token: string, run: AssistantRun): Promise<unknown> {
  const { CopilotClient, RuntimeConnection, defineTool } = await import('@microsoft/copilot-sdk')
  const directory = await mkdtemp(join(tmpdir(), 'cloudblueprint-assistant-'))
  const client = new CopilotClient({
    mode: 'empty',
    runtime: RuntimeConnection.forInProcess({ baseDirectory: directory }),
    github: { token, useLoggedInUser: false },
  })
  let proposal: unknown
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const response = await Promise.race([
      (async () => {
        await client.start()
        const auth = await client.getAuthStatus()
        if (!auth.isAuthenticated) throw new CopilotAssistantError('Copilot authentication failed. Reconnect GitHub and Copilot in your profile.')
        const session = await client.createSession({
          model: run.model,
          systemMessage: { mode: 'append', content: run.system },
          tools: {
            definitions: run.tools.map(tool => defineTool(tool.name, {
              description: tool.description,
              parameters: tool.schema,
              skipPermission: true,
              handler: async (input: unknown) => {
                if (tool.name === proposeToolName) {
                  proposal ??= input
                  return 'Proposal received. Stop now.'
                }
                const result = await runTool(run.tools, tool.name, input)
                return result.content
              },
            })),
            availableTools: run.tools.map(tool => `custom:${tool.name}`),
          },
          permissions: { onRequest: () => ({ kind: 'reject', feedback: 'Only CloudBlueprint catalog tools are available.' }) },
        })
        return session.sendAndWait({ prompt: run.prompt, maxToolTurns: maxTurns }, 150000)
      })(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new CopilotAssistantError('Copilot did not respond in time. Try a smaller request.')), 170000) }),
    ])
    if (proposal !== undefined) return proposal
    const text = typeof response?.data?.content === 'string' ? response.data.content.trim() : ''
    return { summary: text || 'The assistant did not propose any changes.', operations: [] }
  } finally {
    if (timer) clearTimeout(timer)
    try {
      await client.stop()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
}
