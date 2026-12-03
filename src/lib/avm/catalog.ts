import { createHash } from 'crypto'
import { catalogFromCsv, compareVersions, modulePathPattern, parseModuleSchema, versionPattern, type CatalogEntry, type ModuleSchema } from './schema'

const indexUrls: Record<CatalogEntry['kind'], string> = {
  resource: 'https://raw.githubusercontent.com/Azure/Azure-Verified-Modules/main/docs/static/module-indexes/BicepResourceModules.csv',
  pattern: 'https://raw.githubusercontent.com/Azure/Azure-Verified-Modules/main/docs/static/module-indexes/BicepPatternModules.csv',
}
const registry = 'https://mcr.microsoft.com/v2/bicep/'
const catalogTtl = 6 * 60 * 60 * 1000
const versionTtl = 60 * 60 * 1000

export class AvmError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message)
  }
}

interface Cached<T> { value: T; expires: number }

export function createAvmCatalog(request: typeof fetch = fetch, now: () => number = Date.now) {
  let catalog: Cached<CatalogEntry[]> | null = null
  const versions = new Map<string, Cached<string[]>>()
  const schemas = new Map<string, ModuleSchema>()

  async function download(url: string, maxBytes: number, accept?: string): Promise<Buffer> {
    let response: Response
    try {
      response = await request(url, { headers: accept ? { Accept: accept } : {}, signal: AbortSignal.timeout(20000), cache: 'no-store' })
    } catch {
      throw new AvmError(502, 'Could not reach the Azure Verified Modules catalog. Try again shortly.')
    }
    if (response.status === 404) throw new AvmError(404, 'That module or version was not found in the public Bicep registry.')
    if (!response.ok) throw new AvmError(502, 'The Azure Verified Modules catalog returned an error. Try again shortly.')
    const length = Number(response.headers.get('content-length') ?? 0)
    if (length > maxBytes) throw new AvmError(502, 'The module definition is too large to load.')
    const body = Buffer.from(await response.arrayBuffer())
    if (body.length > maxBytes) throw new AvmError(502, 'The module definition is too large to load.')
    return body
  }

  function checkModule(module: string, version?: string) {
    if (!modulePathPattern.test(module) || (version !== undefined && !versionPattern.test(version))) throw new AvmError(400, 'Invalid module or version.')
  }

  return {
    async catalog(): Promise<CatalogEntry[]> {
      if (catalog && catalog.expires > now()) return catalog.value
      try {
        const [resources, patterns] = await Promise.all((['resource', 'pattern'] as const).map(async kind =>
          catalogFromCsv(kind, (await download(indexUrls[kind], 5 * 1024 * 1024)).toString('utf8'))))
        const value = [...resources, ...patterns].sort((left, right) => left.title.localeCompare(right.title))
        if (!value.length) throw new AvmError(502, 'The Azure Verified Modules catalog was empty.')
        catalog = { value, expires: now() + catalogTtl }
        return value
      } catch (error) {
        if (catalog) return catalog.value
        throw error
      }
    },
    async versions(module: string): Promise<string[]> {
      checkModule(module)
      const cached = versions.get(module)
      if (cached && cached.expires > now()) return cached.value
      try {
        const data = JSON.parse((await download(`${registry}${module}/tags/list`, 1024 * 1024)).toString('utf8')) as { tags?: unknown }
        const value = (Array.isArray(data.tags) ? data.tags : []).filter((tag): tag is string => typeof tag === 'string' && versionPattern.test(tag))
          .sort((left, right) => compareVersions(right, left))
        if (!value.length) throw new AvmError(404, 'No published versions were found for this module.')
        versions.set(module, { value, expires: now() + versionTtl })
        return value
      } catch (error) {
        if (cached) return cached.value
        if (error instanceof SyntaxError) throw new AvmError(502, 'The public Bicep registry returned an invalid version list.')
        throw error
      }
    },
    async schema(module: string, version: string): Promise<ModuleSchema> {
      checkModule(module, version)
      const key = `${module}@${version}`
      const cached = schemas.get(key)
      if (cached) return cached
      let manifest: { layers?: Array<{ mediaType?: string; digest?: string }> }
      try {
        manifest = JSON.parse((await download(`${registry}${module}/manifests/${version}`, 256 * 1024, 'application/vnd.oci.image.manifest.v1+json')).toString('utf8'))
      } catch (error) {
        if (error instanceof SyntaxError) throw new AvmError(502, 'The public Bicep registry returned an invalid module manifest.')
        throw error
      }
      const digest = manifest.layers?.find(layer => layer.mediaType === 'application/vnd.ms.bicep.module.layer.v1+json')?.digest
      if (!digest || !/^sha256:[a-f0-9]{64}$/.test(digest)) throw new AvmError(502, 'The module manifest does not contain a compiled template.')
      const blob = await download(`${registry}${module}/blobs/${digest}`, 20 * 1024 * 1024)
      if (`sha256:${createHash('sha256').update(blob).digest('hex')}` !== digest) throw new AvmError(502, 'The downloaded module did not match its registry digest.')
      let template: Record<string, unknown>
      try {
        template = JSON.parse(blob.toString('utf8'))
      } catch {
        throw new AvmError(502, 'The module template could not be read.')
      }
      const schema = parseModuleSchema(module, version, template)
      if (schemas.size >= 300) schemas.delete(schemas.keys().next().value as string)
      schemas.set(key, schema)
      return schema
    },
  }
}

export type AvmCatalog = ReturnType<typeof createAvmCatalog>

let shared: AvmCatalog | undefined
export function getAvmCatalog(): AvmCatalog {
  shared ??= createAvmCatalog()
  return shared
}
