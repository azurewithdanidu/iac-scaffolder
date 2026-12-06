import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { ModuleSchema } from '../avm/schema'
import { validateBicep, type BicepValidation } from '../bicep-validate'
import { generateBicep, type GeneratedBicep } from './generate'
import { canvasSchema } from './model'

const requestSchema = z.object({ canvas: canvasSchema }).strict()

export function createValidateHandler(dependencies: {
  identity: () => Promise<{ id: string } | null>
  origin: () => string | undefined
  validate?: (generated: GeneratedBicep) => Promise<BicepValidation>
  schema?: (module: string, version: string) => Promise<ModuleSchema>
}) {
  return async function POST(request: Request) {
    if (!await dependencies.identity()) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 })
    if (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin()) {
      return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 })
    }
    const text = await request.text()
    if (text.length > 2 * 1024 * 1024) return NextResponse.json({ error: 'The design is too large to validate.' }, { status: 413 })
    let parsed
    try {
      parsed = requestSchema.safeParse(JSON.parse(text))
    } catch {
      return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
    }
    if (!parsed.success) return NextResponse.json({ error: 'The canvas design is not valid.' }, { status: 400 })
    const schemas = new Map<string, ModuleSchema>()
    if (dependencies.schema) {
      await Promise.all(parsed.data.canvas.resources.map(async resource => {
        try { schemas.set(`${resource.module}@${resource.version}`, await (dependencies.schema as NonNullable<typeof dependencies.schema>)(resource.module, resource.version)) } catch { /* reported as a generation issue */ }
      }))
    }
    const generated = generateBicep(parsed.data.canvas, dependencies.schema ? { schemaFor: resource => schemas.get(`${resource.module}@${resource.version}`), strict: true } : {})
    if (generated.issues.length) {
      return NextResponse.json({ status: 'failed', diagnostics: generated.issues.map(issue => ({ level: 'error', code: 'canvas', message: issue.message, line: 0, target: issue.target })) })
    }
    try {
      return NextResponse.json(await (dependencies.validate ?? validateBicep)(generated), { headers: { 'Cache-Control': 'no-store' } })
    } catch (error) {
      console.error('Bicep validation failed:', error instanceof Error ? error.name : 'unknown')
      return NextResponse.json({ error: 'Validation could not be completed. Try again.' }, { status: 502 })
    }
  }
}
