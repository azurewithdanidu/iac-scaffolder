import type { ModuleSchema } from '../avm/schema'
import { generateBicep } from './generate'
import { linkManagedParameters } from './links'
import { canvasSchema, type CanvasModel, type JsonValue } from './model'

export interface CanvasIssue {
  target: string
  level: 'error' | 'warning'
  message: string
  parameter?: string
}

function matchesType(value: JsonValue, type: string): boolean {
  if (type === 'string') return typeof value === 'string'
  if (type === 'int') return typeof value === 'number' && Number.isInteger(value)
  if (type === 'bool') return typeof value === 'boolean'
  if (type === 'array') return Array.isArray(value)
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function validateCanvas(model: CanvasModel, schemas: Map<string, ModuleSchema>): CanvasIssue[] {
  const issues: CanvasIssue[] = []
  const structure = canvasSchema.safeParse(model)
  if (!structure.success) {
    for (const error of structure.error.issues) {
      const [collection, index, ...rest] = error.path
      const owner = collection === 'resources' ? model.resources[Number(index)]?.id : collection === 'links' ? model.links[Number(index)]?.id : String(collection ?? 'canvas')
      const field = rest.filter(part => typeof part === 'string' && !['settings', 'params', 'value', 'expression', 'mode'].includes(part)).join(' ')
      issues.push({
        target: owner ?? 'canvas',
        level: 'error',
        ...(collection === 'resources' && rest[0] === 'params' && typeof rest[1] === 'string' ? { parameter: rest[1] } : {}),
        message: `${field ? `${field}: ` : ''}${error.message === 'Invalid' || error.code === 'invalid_string' ? 'Enter a valid value.' : error.message}`,
      })
    }
  }
  for (const resource of model.resources) {
    const schema = schemas.get(`${resource.module}@${resource.version}`)
    if (!schema) {
      issues.push({ target: resource.id, level: 'warning', message: 'Parameter details are still loading or unavailable, so required values could not be checked.' })
      continue
    }
    const managed = linkManagedParameters(model, resource.id)
    const known = new Map(schema.parameters.map(parameter => [parameter.name, parameter]))
    for (const [name, value] of Object.entries(resource.params)) {
      const parameter = known.get(name)
      if (!parameter) {
        issues.push({ target: resource.id, level: 'error', parameter: name, message: `${name} is not a parameter of version ${resource.version}. Remove it.` })
        continue
      }
      if (value.mode === 'expression') continue
      if (value.mode === 'secure') {
        if (!model.parameterSets?.length) issues.push({ target: resource.id, level: 'error', parameter: name, message: `${name} needs parameters. Upgrade this group to parameters first.` })
        else if (!parameter.secure) issues.push({ target: resource.id, level: 'error', parameter: name, message: `${name} is not a secure parameter of this module.` })
        continue
      }
      if (parameter.secure) {
        issues.push({ target: resource.id, level: 'error', parameter: name, message: `${name} is secure. Choose "Secure parameter" or a Bicep expression instead of storing the value in the repository.` })
      } else if (value.value !== null && !matchesType(value.value, parameter.type)) {
        issues.push({ target: resource.id, level: 'error', parameter: name, message: `${name} must be a ${parameter.type === 'int' ? 'whole number' : parameter.type === 'bool' ? 'true or false value' : parameter.type}.` })
      } else if (parameter.allowedValues && value.value !== null && !parameter.allowedValues.includes(value.value as string | number | boolean)) {
        issues.push({ target: resource.id, level: 'error', parameter: name, message: `${name} must be one of: ${parameter.allowedValues.join(', ')}.` })
      } else if (typeof value.value === 'string' && parameter.requirement === 'required' && !value.value.trim()) {
        issues.push({ target: resource.id, level: 'error', parameter: name, message: `${name} is required.` })
      }
    }
    for (const parameter of schema.parameters) {
      if (resource.params[parameter.name] || managed.has(parameter.name)) continue
      if (parameter.requirement === 'required' && !parameter.hasDefault) {
        issues.push({ target: resource.id, level: 'error', parameter: parameter.name, message: `${parameter.name} is required.` })
      } else if (parameter.requirement === 'conditional') {
        const alternatives = Array.from(parameter.description.matchAll(/`([A-Za-z_][A-Za-z0-9_]*)`/g), match => match[1])
        if (alternatives.some(name => name !== parameter.name && (resource.params[name] || managed.has(name)))) continue
        issues.push({ target: resource.id, level: 'warning', parameter: parameter.name, message: `${parameter.name} may be required. Check its description.` })
      }
    }
  }
  const setIds = model.parameterSets?.map(set => set.id) ?? []
  if (new Set(setIds).size !== setIds.length) issues.push({ target: 'parameters', level: 'error', message: 'Two parameter files use the same identifier.' })
  const schemaFor = (resource: CanvasModel['resources'][number]) => schemas.get(`${resource.module}@${resource.version}`)
  for (const issue of generateBicep(model, { schemaFor }).issues) issues.push({ target: issue.target, level: 'error', message: issue.message })
  return issues
}
