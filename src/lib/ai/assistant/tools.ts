import type { AvmCatalog } from '../../avm/catalog'
import { modulePathPattern, versionPattern, type ModuleSchema } from '../../avm/schema'
import { proposalJsonSchema } from './proposal'

export interface AssistantTool {
  name: string
  description: string
  schema: Record<string, unknown>
  handler?: (input: unknown) => Promise<unknown>
}

export const proposeToolName = 'propose_changes'

function summarize(schema: ModuleSchema, versions: string[]) {
  const names = new Set(schema.parameters.map(parameter => parameter.name))
  return {
    module: schema.module,
    version: schema.version,
    latestVersion: versions[0],
    recentVersions: versions.slice(0, 5),
    title: schema.title,
    description: schema.description,
    supports: {
      privateEndpointLink: names.has('privateEndpoints'),
      vnetIntegrationLink: names.has('virtualNetworkSubnetResourceId'),
      managedIdentity: names.has('managedIdentities') && schema.outputs.some(output => output.name === 'systemAssignedMIPrincipalId'),
      roleAssignments: names.has('roleAssignments') && schema.roles.length > 0,
    },
    parameters: schema.parameters.map(parameter => ({
      name: parameter.name,
      type: parameter.type,
      requirement: parameter.requirement,
      ...(parameter.secure ? { secure: true } : {}),
      ...(parameter.allowedValues ? { allowedValues: parameter.allowedValues.slice(0, 30) } : {}),
      ...(parameter.hasDefault ? { hasDefault: true } : {}),
      description: parameter.description.slice(0, parameter.requirement === 'optional' ? 140 : 400),
    })),
    outputs: schema.outputs.map(output => output.name),
    roles: schema.roles,
  }
}

export function catalogTools(catalog: AvmCatalog): AssistantTool[] {
  return [
    {
      name: 'search_modules',
      description: 'Search Azure Verified Modules for Bicep by service name, alias or resource type. Returns module paths to use with get_module.',
      schema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search words, e.g. "storage account", "app service", "private dns".' },
          kind: { type: 'string', enum: ['resource', 'pattern'] },
        },
        required: ['query'],
        additionalProperties: false,
      },
      async handler(input) {
        const { query, kind } = (input ?? {}) as { query?: unknown; kind?: unknown }
        const terms = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8).map(term => term.length > 3 ? term.replace(/s$/, '') : term)
        const results = (await catalog.catalog())
          .filter(entry => (kind !== 'resource' && kind !== 'pattern' || entry.kind === kind) &&
            terms.every(term => `${entry.title} ${entry.aliases ?? ''} ${entry.module} ${entry.resourceType ?? ''}`.toLowerCase().includes(term)))
          .sort((left, right) => Number(right.status === 'Available') - Number(left.status === 'Available'))
          .slice(0, 12)
          .map(entry => ({ module: entry.module, title: entry.title, aliases: entry.aliases, kind: entry.kind, status: entry.status }))
        return { results }
      },
    },
    {
      name: 'get_module',
      description: 'Get the parameters, requirements, outputs, roles and link support of an AVM module version. Defaults to the latest version.',
      schema: {
        type: 'object',
        properties: { module: { type: 'string', description: 'Module path, e.g. avm/res/key-vault/vault.' }, version: { type: 'string' } },
        required: ['module'],
        additionalProperties: false,
      },
      async handler(input) {
        const { module: modulePath, version } = (input ?? {}) as { module?: unknown; version?: unknown }
        if (typeof modulePath !== 'string' || !modulePathPattern.test(modulePath)) return { error: 'Use a module path from search_modules.' }
        const versions = await catalog.versions(modulePath)
        const selected = typeof version === 'string' && versionPattern.test(version) && versions.includes(version) ? version : versions[0]
        return summarize(await catalog.schema(modulePath, selected), versions)
      },
    },
    {
      name: proposeToolName,
      description: 'Submit the proposed canvas changes and a short summary for the user to review. Call exactly once, at the end.',
      schema: proposalJsonSchema,
    },
  ]
}
