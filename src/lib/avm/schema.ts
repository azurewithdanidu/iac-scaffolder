export type ParameterType = 'string' | 'int' | 'bool' | 'array' | 'object'
export type Requirement = 'required' | 'conditional' | 'optional'

export interface ModuleParameter {
  name: string
  type: ParameterType
  secure: boolean
  requirement: Requirement
  description: string
  allowedValues?: Array<string | number | boolean>
  hasDefault: boolean
  defaultValue?: unknown
  // The module accepts null, so the parameter needs no value.
  nullable?: boolean
}

export interface ModuleOutput {
  name: string
  type: ParameterType
  nullable: boolean
}

export interface ModuleSchema {
  module: string
  version: string
  title: string
  description: string
  parameters: ModuleParameter[]
  outputs: ModuleOutput[]
  roles: string[]
}

export interface CatalogEntry {
  module: string
  kind: 'resource' | 'pattern'
  title: string
  description: string
  status: string
  aliases?: string
  resourceType?: string
}

export const modulePathPattern = /^avm\/(res|ptn|utl)\/[a-z0-9-]+(\/[a-z0-9-]+){1,4}$/
export const versionPattern = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/

export function compareVersions(left: string, right: string): number {
  const a = left.split('.').map(Number)
  const b = right.split('.').map(Number)
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index]
  return 0
}

type ArmType = Record<string, unknown>

function resolve(template: ArmType, type: unknown): ArmType {
  let current = (type ?? {}) as ArmType
  const definitions = (template.definitions ?? {}) as Record<string, ArmType>
  for (let depth = 0; typeof current.$ref === 'string' && depth < 10; depth++) {
    const { $ref, ...rest } = current
    current = { ...definitions[String($ref).split('/').pop() ?? ''], ...rest }
  }
  return current
}

function parameterType(raw: unknown): { type: ParameterType; secure: boolean } {
  const value = String(raw ?? 'object').toLowerCase()
  if (value === 'securestring') return { type: 'string', secure: true }
  if (value === 'secureobject') return { type: 'object', secure: true }
  if (value === 'string' || value === 'int' || value === 'bool' || value === 'array' || value === 'object') return { type: value, secure: false }
  return { type: 'object', secure: false }
}

export function parseModuleSchema(module: string, version: string, template: ArmType): ModuleSchema {
  const metadata = (template.metadata ?? {}) as Record<string, unknown>
  const parameters = Object.entries((template.parameters ?? {}) as Record<string, ArmType>).map(([name, raw]) => {
    const definition = resolve(template, raw)
    const { type, secure } = parameterType(definition.type)
    const description = String(((raw.metadata ?? definition.metadata ?? {}) as Record<string, unknown>).description ?? '')
    const label = /^\s*(Required|Conditional|Optional)\./i.exec(description)?.[1]?.toLowerCase() as Requirement | undefined
    const hasDefault = 'defaultValue' in raw || 'defaultValue' in definition
    const nullable = raw.nullable === true || definition.nullable === true
    const allowed = (raw.allowedValues ?? definition.allowedValues) as unknown
    const parameter: ModuleParameter = {
      name,
      type,
      secure,
      requirement: label ?? (!hasDefault && !nullable ? 'required' : 'optional'),
      description: description.replace(/^\s*(Required|Conditional|Optional)\.\s*/i, ''),
      hasDefault,
      ...(nullable ? { nullable: true } : {}),
    }
    if (Array.isArray(allowed) && allowed.every(item => ['string', 'number', 'boolean'].includes(typeof item))) {
      parameter.allowedValues = allowed as Array<string | number | boolean>
    }
    if (hasDefault) parameter.defaultValue = raw.defaultValue ?? definition.defaultValue
    return parameter
  })
  const order: Record<Requirement, number> = { required: 0, conditional: 1, optional: 2 }
  parameters.sort((left, right) => order[left.requirement] - order[right.requirement] || left.name.localeCompare(right.name))
  const outputs = Object.entries((template.outputs ?? {}) as Record<string, ArmType>).map(([name, raw]) => {
    const definition = resolve(template, raw)
    return { name, type: parameterType(definition.type).type, nullable: raw.nullable === true || definition.nullable === true }
  })
  const roleMap = ((template.variables ?? {}) as Record<string, unknown>).builtInRoleNames
  return {
    module,
    version,
    title: String(metadata.name ?? module),
    description: String(metadata.description ?? ''),
    parameters,
    outputs,
    roles: roleMap && typeof roleMap === 'object' ? Object.keys(roleMap).sort() : [],
  }
}

export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const character = text[index]
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') { field += '"'; index++ } else if (character === '"') quoted = false
      else field += character
    } else if (character === '"') quoted = true
    else if (character === ',') { row.push(field); field = '' }
    else if (character === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = '' }
    else field += character
  }
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row) }
  const [header, ...data] = rows
  if (!header) return []
  return data.filter(item => item.length === header.length).map(item => Object.fromEntries(header.map((key, index) => [key.trim(), item[index].trim()])))
}

export function catalogFromCsv(kind: CatalogEntry['kind'], text: string): CatalogEntry[] {
  return parseCsv(text)
    .filter(row => modulePathPattern.test(row.ModuleName ?? '') && (!row.ParentModule || row.ParentModule.toLowerCase() === 'n/a') && row.ModuleStatus !== 'Deprecated')
    .map(row => ({
      module: row.ModuleName,
      kind,
      title: row.ModuleDisplayName || row.ModuleName,
      description: row.Description ?? '',
      status: row.ModuleStatus || 'Unknown',
      ...(row.AlternativeNames && row.AlternativeNames.toLowerCase() !== 'n/a' ? { aliases: row.AlternativeNames } : {}),
      ...(row.ProviderNamespace ? { resourceType: `${row.ProviderNamespace}/${row.ResourceType}` } : {}),
    }))
}
