// Reads what the landing zone page shows from hand-written Bicep: the modules a template deploys (see canvas/structure.ts) and the parameters it declares.
// This is a tolerant line reader, not a Bicep parser; anything it does not recognise is left out rather than guessed.
import { parseModules, resolveLocalModule, type ModuleInfo } from '../canvas/structure'

export type TemplateComponent = ModuleInfo

export interface TemplateParameter {
  name: string
  type: string
  description?: string
  secure: boolean
}

export function parseTemplate(text: string): { components: TemplateComponent[]; parameters: TemplateParameter[] } {
  const components = parseModules(text)
  const parameters: TemplateParameter[] = []
  let decorators: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.startsWith('@')) { decorators.push(trimmed); continue }
    const declaration = /^param\s+([A-Za-z_][A-Za-z0-9_]*)\s+([^=\r\n]+?)\s*(?:=|$)/.exec(trimmed)
    if (declaration) {
      const description = decorators.map(item => /^@description\(\s*'((?:[^'\\]|\\.)*)'\s*\)/.exec(item)?.[1]).find(Boolean)
      parameters.push({ name: declaration[1], type: declaration[2], ...(description ? { description: description.replace(/\\(.)/g, '$1') } : {}), secure: decorators.some(item => /^@secure\(\s*\)/.test(item)) })
    }
    if (trimmed && !trimmed.startsWith('//')) decorators = []
  }
  return { components, parameters }
}

// The repository path a parameter file's `using` points to, or null when it is not a file in this repository.
export const templateOf = (parameterFilePath: string, using: string | undefined): string | null => using ? resolveLocalModule(parameterFilePath, using) : null
