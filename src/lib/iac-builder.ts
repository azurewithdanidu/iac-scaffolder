import { z } from 'zod'

const moduleSchema = z.object({
  symbol: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(64),
  reference: z.string().regex(/^[A-Za-z0-9_./:@-]+$/).max(250),
  deploymentName: z.string().regex(/^[A-Za-z0-9._()-]+$/).max(64),
  parameters: z.array(z.object({
    name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(64),
    expression: z.string().trim().min(1).max(500).regex(/^[^\r\n]+$/),
  }).strict()).max(30),
}).strict().refine(value => new Set(value.parameters.map(parameter => parameter.name)).size === value.parameters.length, {
  message: 'Parameter names must be unique.',
})

export type IacModule = z.infer<typeof moduleSchema>

const start = '// CloudBlueprint module '
const end = '// End CloudBlueprint module'

function renderModule(input: IacModule): string {
  const definition = moduleSchema.parse(input)
  const parameters = definition.parameters.map(parameter => `    ${parameter.name}: ${parameter.expression}\n`).join('')
  return `${start}${JSON.stringify(definition)}\nmodule ${definition.symbol} '${definition.reference}' = {\n  name: '${definition.deploymentName}'\n  params: {\n${parameters}  }\n}\n${end}\n`
}

export function managedModules(source: string): IacModule[] {
  const modules: IacModule[] = []
  for (const match of Array.from(source.matchAll(/^\/\/ CloudBlueprint module (.+)\n[\s\S]*?^\/\/ End CloudBlueprint module\n/gm))) {
    try {
      const parsed = moduleSchema.safeParse(JSON.parse(match[1]))
      if (parsed.success && renderModule(parsed.data) === match[0]) modules.push(parsed.data)
    } catch {
      // Unrecognized blocks are left untouched.
    }
  }
  return modules
}

export function setManagedModule(source: string, input: IacModule, previousSymbol?: string): string {
  const definition = moduleSchema.parse(input)
  const modules = managedModules(source)
  if (modules.some(item => item.symbol.toLowerCase() === definition.symbol.toLowerCase() && item.symbol !== previousSymbol)) {
    throw new Error('A managed module already uses that symbol.')
  }
  if (previousSymbol) {
    const matches = modules.filter(item => item.symbol === previousSymbol)
    if (matches.length !== 1) throw new Error('This module was changed or duplicated in the source editor. Review it before editing with the form.')
    const oldBlock = renderModule(matches[0])
    const remaining = source.replace(oldBlock, '')
    if (new RegExp(`^\\s*(?:module|resource|param|var|output)\\s+${definition.symbol}\\b`, 'im').test(remaining)) {
      throw new Error('A declaration already uses that symbol.')
    }
    return source.replace(oldBlock, renderModule(definition))
  }
  if (new RegExp(`^\\s*(?:module|resource|param|var|output)\\s+${definition.symbol}\\b`, 'im').test(source)) {
    throw new Error('A declaration already uses that symbol.')
  }
  return `${source}${source && !source.endsWith('\n') ? '\n' : ''}${source ? '\n' : ''}${renderModule(definition)}`
}
