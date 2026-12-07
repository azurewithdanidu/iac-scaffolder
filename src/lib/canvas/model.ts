import { z } from 'zod'
import { modulePathPattern, versionPattern } from '../avm/schema'

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() => z.union([
  z.string().max(10000),
  z.number().int().safe(),
  z.boolean(),
  z.null(),
  z.array(jsonValueSchema).max(200),
  z.record(z.string().max(200), jsonValueSchema),
]))

const reservedWords = new Set(['module', 'resource', 'param', 'var', 'output', 'targetScope', 'import', 'metadata', 'func', 'type', 'if', 'for', 'in', 'true', 'false', 'null', 'existing', 'extension', 'with', 'as', 'assert'])

export const identifierSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,49}$/).refine(value => !reservedWords.has(value), 'Use a name that is not a Bicep keyword.')
const position = z.object({ x: z.number().finite(), y: z.number().finite() }).strict()

export const parameterValueSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('value'), value: jsonValueSchema }).strict(),
  z.object({ mode: z.literal('expression'), expression: z.string().trim().min(1).max(2000).regex(/^[^\r\n]+$/) }).strict(),
  // A secure parameter: no value is stored; each parameter file reads it from an environment variable.
  z.object({ mode: z.literal('secure'), type: z.enum(['string', 'object']) }).strict(),
])
export type ParameterValue = z.infer<typeof parameterValueSchema>

export const resourceOutputSchema = z.object({
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,79}$/),
  type: z.enum(['string', 'int', 'bool', 'array', 'object']),
  nullable: z.boolean(),
}).strict()
export type ResourceOutput = z.infer<typeof resourceOutputSchema>

export const resourceSchema = z.object({
  id: identifierSchema,
  module: z.string().regex(modulePathPattern),
  version: z.string().regex(versionPattern),
  // At subscription scope, the resource group this module deploys into.
  resourceGroup: identifierSchema.optional(),
  deploymentName: z.string().regex(/^[A-Za-z0-9._()-]{1,64}$/),
  position,
  params: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,79}$/), parameterValueSchema),
  outputs: z.array(resourceOutputSchema).max(60).optional(),
}).strict()
export const resourceGroupSchema = z.object({ id: identifierSchema, name: z.string().regex(/^[A-Za-z0-9._()-]{1,90}$/) }).strict()
export type CanvasResourceGroup = z.infer<typeof resourceGroupSchema>
export type CanvasResource = z.infer<typeof resourceSchema>

const cidr = z.string().regex(/^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/).refine(value => {
  const [address, bits] = value.split('/')
  return address.split('.').every(part => Number(part) <= 255) && Number(bits) <= 32
}, 'Enter a valid IPv4 CIDR range, such as 10.0.1.0/24.')
export const subnetSchema = z.object({
  name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/),
  addressPrefix: cidr.optional(),
}).strict()

export const privateEndpointSettings = z.object({
  subnet: subnetSchema,
  service: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/).optional(),
  dns: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('create'), zone: z.string().regex(/^privatelink(\.[a-z0-9-]+)+$/) }).strict(),
    z.object({ mode: z.literal('existing'), zoneResourceId: z.string().regex(/^\/subscriptions\/[^\s'\\]+\/providers\/Microsoft\.Network\/privateDnsZones\/[^\s'\\/]+$/i) }).strict(),
    z.object({ mode: z.literal('none') }).strict(),
  ]),
  disablePublicAccess: z.boolean(),
}).strict()
export const vnetIntegrationSettings = z.object({ subnet: subnetSchema }).strict()
export const roleAssignmentSettings = z.object({
  role: z.string().min(1).max(120).regex(/^[A-Za-z0-9 ()._/-]+$/),
  principalOutput: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
  principalNullable: z.boolean(),
}).strict()

export const diagnosticSettingsSettings = z.object({ allLogs: z.boolean(), allMetrics: z.boolean() }).strict()

const linkBase = { id: z.string().regex(/^[a-z0-9-]{1,64}$/), source: identifierSchema, target: identifierSchema }
export const linkSchema = z.discriminatedUnion('rule', [
  z.object({ ...linkBase, rule: z.literal('private-endpoint'), settings: privateEndpointSettings }).strict(),
  z.object({ ...linkBase, rule: z.literal('vnet-integration'), settings: vnetIntegrationSettings }).strict(),
  z.object({ ...linkBase, rule: z.literal('role-assignment'), settings: roleAssignmentSettings }).strict(),
  z.object({ ...linkBase, rule: z.literal('diagnostic-settings'), settings: diagnosticSettingsSettings }).strict(),
])
export type CanvasLink = z.infer<typeof linkSchema>
export type LinkRule = CanvasLink['rule']

// One parameter set is one .bicepparam file. The first set is the primary one: its values live in the
// resources and links themselves. Other sets hold full or partial overrides keyed by parameter key.
export const parameterSetSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  name: z.string().trim().min(1).max(60),
  environment: z.string().trim().max(30).optional(),
  values: z.record(z.string().min(1).max(200), jsonValueSchema),
}).strict()
export type ParameterSet = z.infer<typeof parameterSetSchema>

export const canvasSchema = z.object({
  schemaVersion: z.literal(1),
  resources: z.array(resourceSchema).max(100),
  links: z.array(linkSchema).max(300),
  // 'subscription' deploys with targetScope = 'subscription' and places each module in an existing resource group.
  scope: z.enum(['resourceGroup', 'subscription']).optional(),
  resourceGroups: z.array(resourceGroupSchema).max(20).optional(),
  customCode: z.string().max(512 * 1024),
  customPosition: position.optional(),
  parameterSets: z.array(parameterSetSchema).min(1).max(20).optional(),
  dnsZoneModuleVersion: z.string().regex(versionPattern).optional(),
  generatedHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  parameterHashes: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/), z.string().regex(/^[a-f0-9]{64}$/)).optional(),
}).strict()
export type CanvasModel = z.infer<typeof canvasSchema>

export const emptyCanvas = (): CanvasModel => ({ schemaVersion: 1, resources: [], links: [], customCode: '' })
export const defaultParameterSet = (): ParameterSet => ({ id: 'default', name: 'default', values: {} })
// New groups start with parameters enabled; groups saved before parameters existed keep inline values until upgraded.
export const newCanvas = (): CanvasModel => ({ ...emptyCanvas(), parameterSets: [defaultParameterSet()] })

export function canvasPath(groupPath: string): string {
  return `.cloudblueprint/groups/${groupPath}.canvas.json`
}

// A group is any Bicep file whose name is a letter or digit followed by letters, digits, "_" or "-", such as infra/network.bicep.
export const groupFileNamePattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.bicep$/

const splitGroupPath = (groupPath: string) => {
  const slash = groupPath.lastIndexOf('/')
  const file = groupPath.slice(slash + 1)
  return { directory: slash >= 0 ? groupPath.slice(0, slash + 1) : '', file, stem: file.replace(/\.bicep$/, '') }
}

// The name shown for a group: its file name without the extension. A main.bicep is named after its folder.
export function groupDisplayName(groupPath: string): string {
  const { directory, stem } = splitGroupPath(groupPath)
  if (stem !== 'main') return stem
  return directory.split('/').filter(Boolean).pop() ?? 'Main group'
}

// main.bicep keeps its parameter files in <folder>/parameters/. Any other template keeps them in
// <folder>/parameters/<name>/ so groups that share a folder never share a file.
export function parameterFileDirectory(groupPath: string): string {
  const { directory, stem } = splitGroupPath(groupPath)
  return `${directory}parameters/${stem === 'main' ? '' : `${stem}/`}`
}

export function parameterFilePath(groupPath: string, setId: string): string {
  return `${parameterFileDirectory(groupPath)}${setId}.bicepparam`
}

// What a parameter file writes after `using`: the path from the file to its template.
export function parameterTemplateReference(groupPath = 'main.bicep'): string {
  const { file, stem } = splitGroupPath(groupPath)
  return stem === 'main' ? `../${file}` : `../../${file}`
}

export function serializeCanvas(model: CanvasModel): string {
  return `${JSON.stringify(model, null, 2)}\n`
}
