import { z } from 'zod'

export interface ClaudeModel {
  id: string
  name: string
}

export class ClaudeError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message)
  }
}

const pageSchema = z.object({
  data: z.array(z.object({ id: z.string().min(1), display_name: z.string().min(1) })),
  has_more: z.boolean(),
  last_id: z.string().nullable(),
})

export async function listClaudeModels(key: string, request: typeof fetch = fetch): Promise<ClaudeModel[]> {
  const models: ClaudeModel[] = []
  let cursor: string | null = null
  const cursors = new Set<string>()
  for (let page = 0; page < 20; page++) {
    const url = new URL('https://api.anthropic.com/v1/models')
    url.searchParams.set('limit', '1000')
    if (cursor) url.searchParams.set('after_id', cursor)
    const response = await request(url, {
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      cache: 'no-store',
    })
    if (response.status === 401 || response.status === 403) throw new ClaudeError(401, 'Claude rejected this API key. Check your account and key.')
    if (response.status === 429) throw new ClaudeError(429, 'Claude is rate limiting requests. Try again later.')
    if (!response.ok) throw new ClaudeError(502, 'Claude could not list models. Try again later.')
    const result = pageSchema.parse(await response.json())
    models.push(...result.data.map(model => ({ id: model.id, name: model.display_name })))
    if (!result.has_more) return models
    if (!result.last_id || cursors.has(result.last_id)) throw new Error('Invalid Claude pagination')
    cursor = result.last_id
    cursors.add(cursor)
  }
  throw new Error('Claude model list exceeded the page limit')
}
