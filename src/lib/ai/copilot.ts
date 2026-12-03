import { mkdtemp, rm } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import { CopilotClient, RuntimeConnection } from '@microsoft/copilot-sdk'
import type { ClaudeModel } from './claude'

export async function listCopilotModels(token: string): Promise<ClaudeModel[]> {
  const directory = await mkdtemp(join(tmpdir(), 'cloudblueprint-copilot-'))
  const client = new CopilotClient({
    mode: 'empty',
    runtime: RuntimeConnection.forInProcess({ baseDirectory: directory }),
    github: { token, useLoggedInUser: false },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const models = await Promise.race([
      (async () => {
        await client.start()
        const auth = await client.getAuthStatus()
        if (!auth.isAuthenticated) throw new Error('Copilot authentication failed')
        return client.listModels()
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Copilot connection timed out')), 30000)
      }),
    ])
    return models.filter(model => model.policy?.state !== 'disabled')
      .map(model => ({ id: model.id, name: model.name }))
  } finally {
    if (timer) clearTimeout(timer)
    try {
      const errors = await client.stop()
      if (errors.length) console.error('Copilot runtime cleanup failed:', errors.length)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
}
