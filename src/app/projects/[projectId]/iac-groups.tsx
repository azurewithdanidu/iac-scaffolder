'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Boxes, ChevronRight, Github, Plus, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { importBicep } from '@/lib/canvas/import'
import { canvasSchema, groupDisplayName, groupFileNamePattern, newCanvas, parameterFilePath } from '@/lib/canvas/model'
import { CanvasEditor, type GroupContext, type OpenedCanvas } from './canvas/canvas-editor'

interface Group { path: string; sha: string }
export interface LinkedRepositorySummary { fullName: string; branch: string }
type SetupCode = 'github-not-configured' | 'github-not-connected' | 'repository-not-linked' | 'repository-unavailable' | 'github-app-key-missing'

const setupCopy: Record<SetupCode, { title: string; body: string; action: string }> = {
  'github-not-configured': { title: 'GitHub is not set up yet', body: 'An administrator needs to configure the GitHub App before IaC groups can be loaded.', action: 'View repository setup' },
  'github-not-connected': { title: 'Connect GitHub to start designing', body: 'IaC groups are stored in a GitHub repository. Connect your GitHub account and link a repository to this project.', action: 'Set up repository' },
  'repository-not-linked': { title: 'Link a repository to start designing', body: 'Choose or create the GitHub repository where this project’s IaC groups are stored.', action: 'Set up repository' },
  'github-app-key-missing': { title: 'Repository access is not ready for project members', body: 'An administrator needs to add the GitHub App ID and private key on the server so developers can use the linked repository.', action: 'View repository setup' },
  'repository-unavailable': { title: 'The linked repository is no longer available', body: 'Access to the repository was removed or it no longer exists. Grant the GitHub App access again or link another repository.', action: 'Fix repository' },
}
interface RepositoryContext { repositoryId: number; installationId: number; branch: string }
interface LoadedGroup {
  path: string
  sha: string
  content: string
  contentHash: string
  canvas: { sha: string; content: string } | null
  parameterFiles?: Array<{ path: string; sha: string; managed?: boolean; content?: string; contentHash?: string }>
  repositoryId: number
  installationId: number
  branch: string
}

function openedSets(data: LoadedGroup): string[] {
  if (!data.canvas) return []
  try {
    const parsed = canvasSchema.safeParse(JSON.parse(data.canvas.content))
    return parsed.success ? (parsed.data.parameterSets ?? []).map(set => set.id) : []
  } catch {
    return []
  }
}

function openCanvas(data: LoadedGroup): OpenedCanvas {
  if (data.canvas) {
    let parsed
    try {
      parsed = canvasSchema.safeParse(JSON.parse(data.canvas.content))
    } catch {
      parsed = null
    }
    if (!parsed?.success) {
      const imported = importBicep(data.content)
      return { model: imported.model, drift: 'invalid', notice: `The saved canvas file could not be read, so the group was rebuilt from the Bicep file: ${imported.imported} resources on the canvas, the rest kept as custom Bicep. Saving replaces the canvas file.` }
    }
    const hashes = parsed.data.parameterHashes ?? {}
    const outside = (parsed.data.parameterSets ?? []).filter(set => {
      const file = data.parameterFiles?.find(item => item.path === parameterFilePath(data.path, set.id))
      return !!file?.contentHash && hashes[set.id] !== undefined && hashes[set.id] !== file.contentHash
    })
    return {
      model: parsed.data,
      drift: parsed.data.generatedHash === data.contentHash ? null : 'changed',
      notice: outside.length ? `${outside.map(set => `${set.id}.bicepparam`).join(', ')} ${outside.length === 1 ? 'was' : 'were'} changed in the repository. Choose what to do in the Parameters section below the canvas.` : null,
    }
  }
  const imported = importBicep(data.content)
  return {
    model: imported.model,
    drift: null,
    notice: imported.imported || imported.model.customCode
      ? `This group has no canvas yet. ${imported.imported ? `${imported.imported} CloudBlueprint module${imported.imported === 1 ? ' was' : 's were'} placed on the canvas. ` : ''}${imported.model.customCode ? 'Existing Bicep is kept as a custom Bicep card. ' : ''}Saving adds a canvas file.`
      : null,
  }
}

export function IacGroups({ projectId, role, onDirtyChange, onRepositoryChange, onSubmitted }: { projectId: string; role: 'admin' | 'developer'; onDirtyChange: (dirty: boolean) => void; onRepositoryChange?: (repository: LinkedRepositorySummary | null) => void; onSubmitted?: () => void }) {
  const [groups, setGroups] = useState<Group[]>([])
  const [repository, setRepository] = useState<RepositoryContext | null>(null)
  const [opened, setOpened] = useState<{ group: GroupContext; canvas: OpenedCanvas; key: number } | null>(null)
  const [dirty, setDirty] = useState(false)
  const [newName, setNewName] = useState('')
  const [newFolder, setNewFolder] = useState('infrastructure')
  const [loading, setLoading] = useState(false)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState('')
  const [setup, setSetup] = useState<SetupCode | null>(null)
  const [empty, setEmpty] = useState(false)
  const endpoint = `/api/github/iac?projectId=${encodeURIComponent(projectId)}`

  const loadGroups = useCallback(async () => {
    setLoading(true)
    setError('')
    setSetup(null)
    try {
      const response = await fetch(endpoint, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) {
        if (data.code && data.code in setupCopy) setSetup(data.code)
        throw new Error(data.error || 'Unable to load IaC groups.')
      }
      setGroups(data.groups)
      setEmpty(!!data.empty)
      setRepository({ repositoryId: data.repositoryId, installationId: data.installationId, branch: data.branch })
      onRepositoryChange?.(typeof data.repository === 'string' ? { fullName: data.repository, branch: data.branch } : null)
    } catch (failure) {
      setGroups([])
      setRepository(null)
      onRepositoryChange?.(null)
      setError(failure instanceof Error ? failure.message : 'Unable to load IaC groups.')
    } finally {
      setLoading(false)
    }
  }, [endpoint, onRepositoryChange])

  useEffect(() => {
    setOpened(null)
    loadGroups()
  }, [loadGroups])

  const dirtyChanged = useCallback((value: boolean) => {
    setDirty(value)
    onDirtyChange(value)
  }, [onDirtyChange])

  const canDiscard = () => !dirty || window.confirm('Discard unsaved canvas changes?')

  // With createIfMissing, a path that is not in the repository starts a new group; one that is opens the existing file.
  async function openGroup(path: string, createIfMissing = false) {
    if (!canDiscard()) return
    setOpening(true)
    setError('')
    try {
      const response = await fetch(`${endpoint}&path=${encodeURIComponent(path)}`, { cache: 'no-store' })
      if (createIfMissing && response.status === 404 && repository) {
        setNewName('')
        setOpened({
          key: Date.now(),
          group: { projectId, path, ...repository, bicepSha: null, canvasSha: null, repoContent: '', parameterFiles: [], openedSetIds: [] },
          canvas: { model: newCanvas(), drift: null, notice: 'New group. It exists only in this browser until you save it through a pull request.' },
        })
        return
      }
      const data = await response.json() as LoadedGroup & { error?: string }
      if (!response.ok) throw new Error(data.error || 'Unable to open the IaC group.')
      setOpened({
        key: Date.now(),
        group: { projectId, path: data.path, branch: data.branch, repositoryId: data.repositoryId, installationId: data.installationId, bicepSha: data.sha, canvasSha: data.canvas?.sha ?? null, repoContent: data.content, parameterFiles: data.parameterFiles ?? [], openedSetIds: openedSets(data) },
        canvas: openCanvas(data),
      })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to open the IaC group.')
    } finally {
      setOpening(false)
    }
  }

  // The group name is the file name: "danidu" in infrastructure becomes infrastructure/danidu.bicep.
  const newGroupPath = (() => {
    const name = newName.trim().replace(/\.bicep$/, '')
    const folder = newFolder.trim().replace(/^\/+|\/+$/g, '')
    const parts = folder ? folder.split('/') : []
    if (!groupFileNamePattern.test(`${name}.bicep`) || !parts.every(part => /^[A-Za-z0-9._-]+$/.test(part) && part !== '.' && part !== '..') || folder.startsWith('.cloudblueprint')) return null
    return `${folder ? `${folder}/` : ''}${name}.bicep`
  })()

  function createGroup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!repository) {
      setError('Refresh the linked repository before creating a group.')
      return
    }
    const path = newGroupPath
    if (!path) {
      setError('Use a group name with letters, numbers, - and _, and a folder such as infrastructure or infrastructure/network.')
      return
    }
    if (groups.some(group => group.path === path)) {
      setError('That IaC group already exists. Open it instead.')
      return
    }
    void openGroup(path, true)
  }

  return (
    <section aria-labelledby="iac-heading" className="mt-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">Infrastructure workspace</p>
          <h2 id="iac-heading" className="mt-2 text-2xl font-semibold tracking-tight">IaC groups</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Open a group to design it visually with Azure Verified Modules.</p>
        </div>
        {!opened && <Button type="button" variant="outline" onClick={loadGroups} disabled={loading || opening}><RefreshCw className="mr-2 h-4 w-4" /> Refresh groups</Button>}
      </div>
      {loading && <p role="status" className="mt-4 text-sm text-slate-500">Loading IaC groups...</p>}
      {opening && <p role="status" className="mt-4 text-sm text-slate-500">Opening group...</p>}
      {setup ? (
        <div className="mt-5 flex flex-col items-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900">
          <span className="rounded-2xl bg-slate-100 p-4 dark:bg-slate-800"><Github aria-hidden="true" className="h-7 w-7" /></span>
          <h3 className="mt-4 text-lg font-semibold">{setupCopy[setup].title}</h3>
          <p className="mt-2 max-w-md text-sm text-slate-600 dark:text-slate-300">{setupCopy[setup].body}</p>
          {role === 'admin'
            ? <Link href={`/projects/${projectId}/repository`} className="mt-5 inline-flex h-10 items-center rounded-md bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700">{setupCopy[setup].action}</Link>
            : <p className="mt-4 text-sm font-medium text-slate-600 dark:text-slate-300">Ask a project admin to finish this setup.</p>}
        </div>
      ) : error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
      {opened ? (
        <CanvasEditor key={opened.key} group={opened.group} initial={opened.canvas} role={role} onSubmitted={onSubmitted} onDirtyChange={dirtyChanged}
          onClose={() => { if (canDiscard()) { setOpened(null); dirtyChanged(false); loadGroups() } }} />
      ) : !loading && (
        <div className="mt-5">
          {groups.length > 0 && (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {groups.map(group => (
                <li key={group.path}>
                  <button type="button" onClick={() => openGroup(group.path)} disabled={opening} className="flex h-full w-full items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:border-blue-400 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900">
                    <span className="rounded-xl bg-blue-50 p-3 text-blue-700"><Boxes aria-hidden="true" className="h-5 w-5" /></span>
                    <span className="min-w-0 flex-1"><span className="block font-semibold">{groupDisplayName(group.path)}</span><span className="mt-1 block break-all text-xs text-slate-500">{group.path}</span></span>
                    <ChevronRight aria-hidden="true" className="h-4 w-4 text-slate-400" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {empty && <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">This repository is empty. Changes are only proposed through pull requests, so create an initial commit on GitHub (for example a README) before saving a group.</p>}
          {!error && groups.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500 dark:border-slate-700">No IaC groups found. Create your first group below.</p>}
          {!error && (
            <form onSubmit={createGroup} className="mt-5 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="min-w-0 flex-1"><label htmlFor="group-name" className="mb-1 block text-sm font-medium">Group name</label><Input id="group-name" value={newName} onChange={event => setNewName(event.target.value)} placeholder="network" required /></div>
              <div className="min-w-0 flex-1"><label htmlFor="group-folder" className="mb-1 block text-sm font-medium">Folder</label><Input id="group-folder" value={newFolder} onChange={event => setNewFolder(event.target.value)} placeholder="infrastructure" /></div>
              <Button type="submit" variant="outline" disabled={opening}><Plus className="mr-2 h-4 w-4" /> Create group</Button>
              <p className="w-full text-xs text-slate-500">{newGroupPath ? <>The Bicep file is <span className="font-mono">{newGroupPath}</span>. An existing file at that path is opened instead.</> : 'The group name is the Bicep file name. Use letters, numbers, - and _.'}</p>
            </form>
          )}
        </div>
      )}
    </section>
  )
}
