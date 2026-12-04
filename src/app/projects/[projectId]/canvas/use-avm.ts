'use client'

import { useCallback, useRef, useState } from 'react'
import type { CatalogEntry, ModuleSchema } from '@/lib/avm/schema'

async function getJson<T>(query: string): Promise<T> {
  const response = await fetch(`/api/avm?${query}`, query.startsWith('view=schema') ? undefined : { cache: 'no-store' })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || 'Unable to load Azure Verified Modules.')
  return data as T
}

export const schemaKey = (module: string, version: string) => `${module}@${version}`

export function useAvm() {
  const [catalog, setCatalog] = useState<CatalogEntry[] | null>(null)
  const [catalogError, setCatalogError] = useState('')
  const [schemas, setSchemas] = useState<Map<string, ModuleSchema>>(new Map())
  const [schemaErrors, setSchemaErrors] = useState<Map<string, string>>(new Map())
  const pending = useRef(new Map<string, Promise<ModuleSchema | undefined>>())
  const versionCache = useRef(new Map<string, Promise<string[]>>())

  const loadCatalog = useCallback(async () => {
    setCatalogError('')
    try {
      setCatalog((await getJson<{ modules: CatalogEntry[] }>('view=catalog')).modules)
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : 'Unable to load the module catalog.')
    }
  }, [])

  const versions = useCallback((module: string) => {
    let request = versionCache.current.get(module)
    if (!request) {
      request = getJson<{ versions: string[] }>(`view=versions&module=${encodeURIComponent(module)}`).then(data => data.versions)
      request.catch(() => versionCache.current.delete(module))
      versionCache.current.set(module, request)
    }
    return request
  }, [])

  const ensureSchema = useCallback((module: string, version: string) => {
    const key = schemaKey(module, version)
    let request = pending.current.get(key)
    if (!request) {
      request = getJson<{ schema: ModuleSchema }>(`view=schema&module=${encodeURIComponent(module)}&version=${encodeURIComponent(version)}`)
        .then(data => {
          setSchemas(current => new Map(current).set(key, data.schema))
          setSchemaErrors(current => { const next = new Map(current); next.delete(key); return next })
          return data.schema
        })
        .catch(error => {
          pending.current.delete(key)
          setSchemaErrors(current => new Map(current).set(key, error instanceof Error ? error.message : 'Unable to load parameters.'))
          return undefined
        })
      pending.current.set(key, request)
    }
    return request
  }, [])

  return { catalog, catalogError, loadCatalog, versions, schemas, schemaErrors, ensureSchema }
}

export type AvmState = ReturnType<typeof useAvm>
