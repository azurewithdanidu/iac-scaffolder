'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { managedModules, setManagedModule, type IacModule } from '@/lib/iac-builder'

interface Group { path: string; sha: string }
interface RepositoryContext { repositoryId: number; installationId: number; branch: string }
interface Editor extends RepositoryContext { path: string; sha: string | null; content: string; savedContent: string }

const initialModule: IacModule = {
  symbol: '',
  reference: '',
  deploymentName: '',
  parameters: [],
}

export function IacGroups({ projectId, repositoryRevision, onDirtyChange }: { projectId: string; repositoryRevision: number; onDirtyChange: (dirty: boolean) => void }) {
  const [groups, setGroups] = useState<Group[]>([])
  const [repository, setRepository] = useState<RepositoryContext | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [newPath, setNewPath] = useState('')
  const [moduleDraft, setModule] = useState<IacModule>(initialModule)
  const [editingModule, setEditingModule] = useState<string | undefined>()
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const endpoint = `/api/github/iac?projectId=${encodeURIComponent(projectId)}`

  const loadGroups = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await fetch(endpoint, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load IaC groups.')
      setGroups(data.groups)
      setRepository({ repositoryId: data.repositoryId, installationId: data.installationId, branch: data.branch })
    } catch (error) {
      setGroups([])
      setRepository(null)
      setError(error instanceof Error ? error.message : 'Unable to load IaC groups.')
    } finally {
      setLoading(false)
    }
  }, [endpoint])

  useEffect(() => {
    setEditor(null)
    setMessage('')
    loadGroups()
  }, [loadGroups, repositoryRevision])

  useEffect(() => {
    const dirty = !!editor && editor.content !== editor.savedContent
    onDirtyChange(dirty)
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [editor, onDirtyChange])

  function canDiscard() {
    return !editor || editor.content === editor.savedContent || window.confirm('Discard unsaved IaC changes?')
  }

  async function openGroup(path: string) {
    if (!canDiscard()) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch(`${endpoint}&path=${encodeURIComponent(path)}`, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to open the IaC group.')
      setEditor({ path: data.path, sha: data.sha, content: data.content, savedContent: data.content, repositoryId: data.repositoryId, installationId: data.installationId, branch: data.branch })
      setModule(initialModule)
      setEditingModule(undefined)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to open the IaC group.')
    } finally {
      setBusy(false)
    }
  }

  function createGroup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canDiscard()) return
    if (!repository) {
      setError('Refresh the linked repository before creating a group.')
      return
    }
    const path = newPath.trim()
    if (!/^(?:[A-Za-z0-9._-]+\/)*main\.bicep$/.test(path) || path.split('/').some(part => part === '.' || part === '..')) {
      setError('Use main.bicep or a path such as infrastructure/network/main.bicep.')
      return
    }
    if (groups.some(group => group.path === path)) {
      setError('That IaC group already exists. Open it instead.')
      return
    }
    const content = "targetScope = 'resourceGroup'\n"
    setEditor({ ...repository, path, sha: null, content, savedContent: '' })
    setNewPath('')
    setError('')
    setMessage('New group is a local draft until you save it to GitHub.')
    setModule(initialModule)
    setEditingModule(undefined)
  }

  function applyModule(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editor) return
    try {
      setEditor({ ...editor, content: setManagedModule(editor.content, moduleDraft, editingModule) })
      setEditingModule(undefined)
      setModule(initialModule)
      setError('')
      setMessage('Module added to the draft. Review the Bicep before saving.')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to update the module.')
    }
  }

  async function saveGroup() {
    if (!editor || !window.confirm(`Commit ${editor.path} to the linked repository's ${editor.branch} branch? This does not deploy infrastructure.`)) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      let response: Response
      let data: { error?: string; sha?: string }
      try {
        response = await fetch('/api/github/iac', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId, path: editor.path, content: editor.content, sha: editor.sha, repositoryId: editor.repositoryId, installationId: editor.installationId, branch: editor.branch }),
        })
        data = await response.json()
      } catch {
        throw new Error('The save could not be confirmed. Check the file on GitHub before retrying.')
      }
      if (!response.ok) throw new Error(data.error || 'Unable to save the IaC group.')
      if (!data.sha) throw new Error('The save could not be confirmed. Check the file on GitHub before retrying.')
      setEditor({ ...editor, sha: data.sha, savedContent: editor.content })
      setMessage('Committed to GitHub. No deployment was performed.')
      await loadGroups()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to save the IaC group.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="iac-heading" className="mt-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="iac-heading" className="text-xl font-semibold">IaC groups</h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Each main.bicep file in the linked repository is an IaC group.</p>
        </div>
        <Button type="button" variant="outline" onClick={loadGroups} disabled={loading || busy}>Refresh groups</Button>
      </div>
      {loading && <p className="mt-4 text-sm text-slate-500">Loading IaC groups...</p>}
      {error && <p role="alert" className="mt-4 text-sm text-red-700 dark:text-red-400">{error}</p>}
      {message && <p role="status" className="mt-4 text-sm text-slate-600 dark:text-slate-300">{message}</p>}
      {!loading && groups.length > 0 && (
        <ul className="mt-4 space-y-2">
          {groups.map(group => <li key={group.path}><button type="button" onClick={() => openGroup(group.path)} disabled={busy} className="text-left text-sm font-medium text-blue-700 hover:underline dark:text-blue-400">{group.path}</button></li>)}
        </ul>
      )}
      {!loading && !error && groups.length === 0 && <p className="mt-4 text-sm text-slate-500">No main.bicep files found. Create your first group below.</p>}
      {!loading && !error && (
        <form onSubmit={createGroup} className="mt-5 flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <label htmlFor="group-path" className="mb-1 block text-sm font-medium">New group path</label>
            <Input id="group-path" value={newPath} onChange={event => setNewPath(event.target.value)} placeholder="infrastructure/main.bicep" required />
          </div>
          <Button type="submit" variant="outline" disabled={busy}>New IaC group</Button>
        </form>
      )}
      {editor && (
        <fieldset disabled={busy} className="mt-6 space-y-5 border-t border-slate-200 pt-6 dark:border-slate-800">
          <h3 className="font-semibold">{editor.path} {editor.sha === null && <span className="text-sm font-normal text-slate-500">(new draft)</span>}</h3>
          <p className="text-sm text-slate-600 dark:text-slate-300">Add Azure Verified Modules using the form, or edit the Bicep directly. Existing code remains unchanged unless you edit it. Validate the template before deploying.</p>
          {managedModules(editor.content).length > 0 && (
            <div>
              <h4 className="text-sm font-semibold">Modules added with CloudBlueprint</h4>
              <ul className="mt-2 space-y-1">
                {managedModules(editor.content).map(item => (
                  <li key={item.symbol}>
                    <button type="button" className="text-sm text-blue-700 hover:underline dark:text-blue-400" onClick={() => { setModule(item); setEditingModule(item.symbol) }}>Edit {item.symbol}</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <form onSubmit={applyModule} className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-700">
            <h4 className="font-semibold">{editingModule ? 'Edit module' : 'Add module'}</h4>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label htmlFor="module-symbol" className="mb-1 block text-sm font-medium">Bicep symbol</label><Input id="module-symbol" value={moduleDraft.symbol} onChange={event => setModule({ ...moduleDraft, symbol: event.target.value })} required pattern="[A-Za-z_][A-Za-z0-9_]*" /></div>
              <div><label htmlFor="module-deployment" className="mb-1 block text-sm font-medium">Deployment name</label><Input id="module-deployment" value={moduleDraft.deploymentName} onChange={event => setModule({ ...moduleDraft, deploymentName: event.target.value })} required /></div>
            </div>
            <div>
              <label htmlFor="module-template" className="mb-1 block text-sm font-medium">Start from a previous scaffolder module</label>
              <select id="module-template" value="" onChange={event => {
                if (event.target.value) setModule({
                  ...moduleDraft,
                  reference: event.target.value,
                  parameters: moduleDraft.parameters.length ? moduleDraft.parameters : [{ name: 'name', expression: '' }, { name: 'location', expression: '' }],
                })
              }}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                <option value="">Choose a module or enter a reference below</option>
                <option value="br/public:avm/res/storage/storage-account:0.14.3">Storage account</option>
                <option value="br/public:avm/res/network/virtual-network:0.7.1">Virtual network</option>
                <option value="br/public:avm/res/key-vault/vault:0.9.0">Key Vault</option>
              </select>
            </div>
            <div><label htmlFor="module-reference" className="mb-1 block text-sm font-medium">Module reference</label><Input id="module-reference" value={moduleDraft.reference} onChange={event => setModule({ ...moduleDraft, reference: event.target.value })} placeholder="br/public:avm/res/storage/storage-account:0.14.3" required /></div>
            <p className="text-xs text-slate-500">Use an Azure Verified Module reference or a local Bicep path. The examples reuse older versions and suggest common parameters, not a complete configuration. Check the version and required parameters before saving. Do not enter secrets in the source or parameter expressions.</p>
            <h5 className="text-sm font-medium">Module parameters</h5>
            {moduleDraft.parameters.map((parameter, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
                <Input aria-label={`Parameter ${index + 1} name`} placeholder="Parameter name" value={parameter.name} onChange={event => setModule({ ...moduleDraft, parameters: moduleDraft.parameters.map((item, i) => i === index ? { ...item, name: event.target.value } : item) })} required />
                <Input aria-label={`Parameter ${index + 1} Bicep expression`} placeholder="Bicep expression, e.g. 'example' or location" value={parameter.expression} onChange={event => setModule({ ...moduleDraft, parameters: moduleDraft.parameters.map((item, i) => i === index ? { ...item, expression: event.target.value } : item) })} required />
                <Button type="button" variant="outline" onClick={() => setModule({ ...moduleDraft, parameters: moduleDraft.parameters.filter((_, i) => i !== index) })}>Remove</Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-3">
              <Button type="button" variant="outline" onClick={() => setModule({ ...moduleDraft, parameters: [...moduleDraft.parameters, { name: '', expression: '' }] })}>Add parameter</Button>
              <Button type="submit">{editingModule ? 'Update draft module' : 'Add to draft'}</Button>
              {editingModule && <Button type="button" variant="outline" onClick={() => { setModule(initialModule); setEditingModule(undefined) }}>Cancel edit</Button>}
            </div>
          </form>
          <div>
            <label htmlFor="group-source" className="mb-1 block text-sm font-medium">Bicep source</label>
            <textarea id="group-source" spellCheck={false} rows={18} value={editor.content} onChange={event => setEditor({ ...editor, content: event.target.value })}
              className="w-full rounded-md border border-slate-300 bg-white p-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950" />
          </div>
          <Button type="button" onClick={saveGroup} disabled={busy || editor.content === editor.savedContent}>{busy ? 'Saving...' : 'Save to GitHub'}</Button>
        </fieldset>
      )}
    </section>
  )
}
