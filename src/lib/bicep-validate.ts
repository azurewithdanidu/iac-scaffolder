import { execFile } from 'child_process'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import type { GeneratedBicep } from './canvas/generate'

export interface BicepDiagnostic {
  level: 'error' | 'warning' | 'info'
  code: string
  message: string
  line: number
  target?: string
}

export type BicepValidation =
  | { status: 'passed' | 'failed'; diagnostics: BicepDiagnostic[] }
  | { status: 'skipped' | 'unavailable'; reason: string; diagnostics: [] }

const allowedModule = /^br\/public:avm\/[a-z0-9/-]+:\d+\.\d+\.\d+$/

// Local file functions, imports and non-public modules could read server files or reach other registries during a server-side build.
export function unsafeForServerBuild(content: string): string | null {
  if (/\bload[A-Za-z]*\s*\(/.test(content)) return 'The template uses a load function that reads local files.'
  if (/^\s*(import|extension|using)\b/m.test(content)) return 'The template uses import, extension or using statements.'
  for (const match of Array.from(content.matchAll(/^\s*module\s+[A-Za-z_][A-Za-z0-9_]*\s+'([^']*)'/gm))) {
    if (!allowedModule.test(match[1])) return `The template references ${match[1]}, which is not a public Azure Verified Module.`
  }
  return null
}

export function parseDiagnostics(output: string, generated: Pick<GeneratedBicep, 'ranges'>): BicepDiagnostic[] {
  const diagnostics: BicepDiagnostic[] = []
  for (const line of output.split(/\r?\n/)) {
    const match = /\((\d+),\d+\)\s*:\s*(Error|Warning|Info)\s+([A-Za-z0-9-]+):\s*(.*)$/.exec(line)
    if (!match) continue
    const lineNumber = Number(match[1])
    const message = match[4].replace(/\s*\[https?:\/\/[^\]]+\]$/, '')
    diagnostics.push({
      level: match[2].toLowerCase() as BicepDiagnostic['level'],
      code: match[3],
      message,
      line: lineNumber,
      target: generated.ranges.find(range => lineNumber >= range.start && lineNumber <= range.end)?.target,
    })
  }
  return diagnostics
}

let running = 0
const waiting: Array<() => void> = []
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>(resolve => waiting.push(resolve))
  running++
  try {
    return await work()
  } finally {
    running--
    waiting.shift()?.()
  }
}

export async function validateBicep(generated: GeneratedBicep, bicepPath = process.env.BICEP_PATH || 'bicep'): Promise<BicepValidation> {
  const unsafe = unsafeForServerBuild(generated.content)
  if (unsafe) return { status: 'skipped', reason: `${unsafe} Validate this file in your repository or pipeline.`, diagnostics: [] }
  return slot(async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cloudblueprint-bicep-'))
    try {
      const file = join(directory, 'main.bicep')
      await writeFile(file, generated.content, { mode: 0o600 })
      await writeFile(join(directory, 'bicepconfig.json'), '{}\n', { mode: 0o600 })
      const result = await new Promise<{ code: number | null; output: string; missing: boolean }>(resolve => {
        execFile(bicepPath, ['build', file, '--stdout'], {
          cwd: directory,
          timeout: 120000,
          maxBuffer: 32 * 1024 * 1024,
          env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? directory, DOTNET_CLI_TELEMETRY_OPTOUT: '1', BICEP_TRACING_ENABLED: 'false' } as unknown as NodeJS.ProcessEnv,
        }, (error, _stdout, stderr) => {
          const code = error && typeof (error as NodeJS.ErrnoException).code === 'number' ? Number((error as NodeJS.ErrnoException).code) : error ? 1 : 0
          resolve({ code, output: String(stderr), missing: (error as NodeJS.ErrnoException | null)?.code === 'ENOENT' })
        })
      })
      if (result.missing) return { status: 'unavailable', reason: 'The Bicep CLI is not installed on the server. Install it or set BICEP_PATH to enable validation.', diagnostics: [] }
      const diagnostics = parseDiagnostics(result.output, generated)
      if (result.code !== 0 && !diagnostics.some(item => item.level === 'error')) {
        diagnostics.push({ level: 'error', code: 'build', message: 'Bicep could not compile the template. Check network access to the public registry and try again.', line: 1 })
      }
      return { status: diagnostics.some(item => item.level === 'error') ? 'failed' : 'passed', diagnostics }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
}
