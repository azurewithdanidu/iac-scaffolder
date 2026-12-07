// Reads what the landing zone page shows from hand-written Bicep: the modules a template deploys and the parameters it declares.
// This is a tolerant line reader, not a Bicep parser; anything it does not recognise is left out rather than guessed.

export interface TemplateComponent {
  symbol: string
  reference: string
  // 'avm' is a public Azure Verified Module, 'registry' another registry module, 'local' a file in the repository.
  kind: 'avm' | 'registry' | 'local'
  title: string
  version?: string
}

export interface TemplateParameter {
  name: string
  type: string
  description?: string
  secure: boolean
}

const words = (text: string) => text.split(/[-_]/).filter(Boolean).map(word => word[0].toUpperCase() + word.slice(1)).join(' ')

export function componentOf(symbol: string, reference: string): TemplateComponent {
  const avm = /^br\/public:(avm\/(?:res|ptn|utl)\/[a-z0-9/-]+):(\d+\.\d+\.\d+)$/.exec(reference)
  if (avm) return { symbol, reference, kind: 'avm', title: words(avm[1].split('/').pop() ?? avm[1]), version: avm[2] }
  if (/^(br|ts)[/:]/.test(reference)) {
    const [path, version] = reference.replace(/^(br|ts)[/:]/, '').split(':')
    return { symbol, reference, kind: 'registry', title: words((path.split('/').pop() ?? path).replace(/\.bicep$/, '')), ...(version ? { version } : {}) }
  }
  return { symbol, reference, kind: 'local', title: words((reference.split('/').pop() ?? reference).replace(/\.bicep$/, '')) }
}

export function parseTemplate(text: string): { components: TemplateComponent[]; parameters: TemplateParameter[] } {
  const components = Array.from(text.matchAll(/^module\s+([A-Za-z_][A-Za-z0-9_]*)\s+'([^'\n]+)'/gm), match => componentOf(match[1], match[2]))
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
export function templateOf(parameterFilePath: string, using: string | undefined): string | null {
  if (!using || /^(br|ts)[/:]/.test(using) || using.startsWith('/') || using.includes('\\')) return null
  const parts = parameterFilePath.split('/').slice(0, -1)
  for (const part of using.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') { if (!parts.length) return null; parts.pop() } else parts.push(part)
  }
  return parts.length && /\.bicep$/.test(parts[parts.length - 1]) ? parts.join('/') : null
}
