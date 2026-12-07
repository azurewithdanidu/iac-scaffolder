import { parseBicepParam } from '../canvas/bicepparam'
import { indexTree, textFromBlob } from '../github/api'
import { GitHubApiError, type GitHubClient } from '../github/client'
import { parseTemplate, templateOf } from './template'

// Parameter files are the only files the landing zone writes. Templates, canvases and everything else are refused by path.
const parameterFilePattern = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.bicepparam$/
export const isParameterFilePath = (path: string) => path.length <= 1024 && parameterFilePattern.test(path) && path.split('/').every(part => part !== '.' && part !== '..')

// Bicep files the page may read to show what a local module contains. Reading only: they are never written from the landing zone.
export const isBicepSourcePath = (path: string) => path.length <= 1024 && /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.bicep$/.test(path) && path.split('/').every(part => part !== '.' && part !== '..')

export const maxFiles = 150
export const maxTemplates = 80
export const maxFileBytes = 256 * 1024
export const regular = (entry: { type: string; mode: string }) => entry.type === 'blob' && (entry.mode === '100644' || entry.mode === '100755')

// Blobs are addressed by their hash, so a repository's file never changes under the same key.
const blobCache = new Map<string, string>()

export async function mapLimited<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await work(items[index])
    }
  }))
  return results
}


// Blobs are addressed by their hash, so reading one again is only a cache lookup.
export async function readText(client: GitHubClient, repositoryId: number, fullName: string, entry: { sha: string; size?: number }) {
  const key = `${repositoryId}:${entry.sha}`
  const cached = blobCache.get(key)
  if (cached !== undefined) return cached
  const blob = await client.iacBlob(fullName, entry.sha)
  if (blob.sha !== entry.sha || blob.content.length !== entry.size) throw new GitHubApiError(502, 'GitHub returned inconsistent file contents.')
  const text = textFromBlob(blob.content)
  if (blobCache.size >= 1000) blobCache.delete(blobCache.keys().next().value as string)
  blobCache.set(key, text)
  return text
}

// Everything the landing zone shows and the assistant reads: each parameter file with its parsed values and text, and the templates they use.
export async function loadLandingZone(client: GitHubClient, repository: { id: number; fullName: string }) {
  const { fullName, id: repositoryId } = repository
  const tree = await client.iacTree(fullName)
  const index = indexTree(tree.entries)
  const found = tree.entries.filter(regular).filter(entry => isParameterFilePath(entry.path) && entry.size !== undefined && entry.size <= maxFileBytes).sort((left, right) => left.path.localeCompare(right.path))
  const shown = found.slice(0, maxFiles)
  const files = await mapLimited(shown, 8, async entry => {
    try {
      const text = await readText(client, repositoryId, fullName, entry)
      const parsed = parseBicepParam(text)
      return { entry, text, parsed, template: templateOf(entry.path, parsed.using), error: null as string | null }
    } catch (error) {
      if (error instanceof GitHubApiError && error.status !== 422) throw error
      return { entry, text: null, parsed: null, template: null, error: 'This file could not be read.' }
    }
  })
  const templatePaths = Array.from(new Set(files.flatMap(file => file.template ? [file.template] : [])))
    .filter(path => { const entry = index.get(path); return !!entry && regular(entry) && entry.size !== undefined && entry.size <= maxFileBytes })
  const templates = await mapLimited(templatePaths.slice(0, maxTemplates), 8, async path => {
    const entry = index.get(path) as { sha: string; size?: number }
    try {
      return { path, sha: entry.sha, ...parseTemplate(await readText(client, repositoryId, fullName, entry)) }
    } catch {
      return { path, sha: entry.sha, components: [], parameters: [] }
    }
  })
  return {
    tree, files, templates,
    declared: new Map(templates.map(template => [template.path, new Map(template.parameters.map(parameter => [parameter.name, parameter]))])),
    truncated: found.length > shown.length || templatePaths.length > maxTemplates,
  }
}
