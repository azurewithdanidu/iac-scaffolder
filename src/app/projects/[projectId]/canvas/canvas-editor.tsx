'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowLeft, LayoutGrid, CheckCircle2, ExternalLink, FileCode2, GitPullRequest, Link2, Loader2, Plus, ShieldCheck, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { CatalogEntry } from '@/lib/avm/schema'
import { diffLines } from '@/lib/canvas/diff'
import { autoArrange } from '@/lib/canvas/layout'
import { parseModules } from '@/lib/canvas/structure'
import { previewChanges, type CanvasPreview } from '@/lib/canvas/preview'
import { generateBicep, moduleDefault } from '@/lib/canvas/generate'
import { importBicep } from '@/lib/canvas/import'
import { createLink, dnsZoneModule, linkManagedParameters, linkOptions, ruleInfo, type LinkOption } from '@/lib/canvas/links'
import { identifierSchema, parameterFilePath, serializeCanvas, type CanvasLink, type CanvasModel, type CanvasResource } from '@/lib/canvas/model'
import { adoptParameterFile, importParameterFile } from '@/lib/canvas/adopt'
import {
  addParameterSet, applySet, commitLink, commitResourceParameter, defaultOutputs, deleteParameterSet, hasParameters, makePrimary, removeLinkValues, removeResourceValues,
  renameParameterSet, renameResourceValues, setParameterValue, upgradeToParameters,
} from '@/lib/canvas/parameters'
import { validateCanvas, type CanvasIssue } from '@/lib/canvas/validate'
import { IacCanvas, customNodeId, type CanvasSelection } from '../iac-canvas'
import { AssistantPanel } from './assistant-panel'
import { CodeView, type ParameterApplied } from './code-view'
import { LinkPanel } from './link-panel'
import { ParametersPanel } from './parameters-panel'
import { ScopePanel } from './scope-panel'
import { ResourcePalette } from './palette'
import { ResourceForm } from './resource-form'
import { schemaKey, useAvm } from './use-avm'

export interface GroupContext {
  projectId: string
  path: string
  branch: string
  repositoryId: number
  installationId: number
  bicepSha: string | null
  canvasSha: string | null
  repoContent: string
  parameterFiles: Array<{ path: string; sha: string; managed?: boolean; content?: string; contentHash?: string }>
  openedSetIds: string[]
}

export interface OpenedCanvas {
  model: CanvasModel
  notice: string | null
  drift: 'changed' | 'invalid' | null
}

type ServerCheck =
  | { status: 'running' }
  | { status: 'passed' | 'failed'; diagnostics: Array<{ level: string; code: string; message: string; line: number; target?: string; file?: string }>; content: string }
  | { status: 'skipped' | 'unavailable'; reason: string; content: string }
  | { status: 'error'; message: string; content: string }

interface SaveResult { branch: string; pullRequestUrl: string; pullRequestNumber: number }

function camel(value: string): string {
  const words = value.split(/[^A-Za-z0-9]+/).filter(Boolean)
  const joined = words.map((word, index) => index ? word[0].toUpperCase() + word.slice(1) : word.toLowerCase()).join('')
  return /^[A-Za-z_]/.test(joined) ? joined.slice(0, 40) : `r${joined}`.slice(0, 40)
}

export function CanvasEditor({ group, initial, role, onSubmitted, onClose, onDirtyChange }: {
  group: GroupContext
  initial: OpenedCanvas
  role: 'admin' | 'developer'
  onSubmitted?: () => void
  onClose: () => void
  onDirtyChange: (dirty: boolean) => void
}) {
  const avm = useAvm()
  const { ensureSchema, versions, schemas, schemaErrors } = avm
  const [model, setModel] = useState(initial.model)
  const [baseline, setBaseline] = useState(() => serializeCanvas(initial.model))
  const [selection, setSelection] = useState<CanvasSelection | null>(null)
  const [palette, setPalette] = useState(false)
  const [assistant, setAssistant] = useState(false)
  const [undoModel, setUndoModel] = useState<CanvasModel | null>(null)
  const [proposed, setProposed] = useState<CanvasModel | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [versionLists, setVersionLists] = useState<Map<string, string[]>>(new Map())
  const [driftAccepted, setDriftAccepted] = useState(initial.drift === null)
  const [notice, setNotice] = useState(initial.notice ?? '')
  const [error, setError] = useState('')
  const [showIssues, setShowIssues] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [check, setCheck] = useState<ServerCheck | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<SaveResult | null>(null)
  const [activeSetId, setActiveSetId] = useState(initial.model.parameterSets?.[0]?.id ?? '')
  const [handledOutside, setHandledOutside] = useState<Set<string>>(new Set())
  // The canvas or the files as code. Text typed in the code view stays a draft until it is applied to the design.
  const [view, setView] = useState<'canvas' | 'code'>('canvas')
  const [codeDrafts, setCodeDrafts] = useState<Record<string, string>>({})

  const fileName = group.path.slice(group.path.lastIndexOf('/') + 1)
  const generated = useMemo(() => generateBicep(model, { groupPath: group.path, schemaFor: resource => schemas.get(schemaKey(resource.module, resource.version)) }), [model, schemas, group.path])
  const parametersOn = hasParameters(model)
  const activeSet = model.parameterSets?.find(set => set.id === activeSetId) ?? model.parameterSets?.[0]
  const viewModel = useMemo(() => applySet(model, activeSet?.id, generated.parameters), [model, activeSet?.id, generated.parameters])
  const repoParameter = useCallback((setId: string) => group.parameterFiles.find(file => file.path === parameterFilePath(group.path, setId))?.content ?? '', [group.parameterFiles, group.path])
  const reviewFiles = useMemo(() => {
    const files = [{ path: group.path, before: group.repoContent, after: generated.content, removed: false }]
    for (const file of generated.parameterFiles) files.push({ path: parameterFilePath(group.path, file.setId), before: repoParameter(file.setId), after: file.content, removed: false })
    const current = new Set(generated.parameterFiles.map(file => file.setId))
    for (const id of group.openedSetIds) if (!current.has(id)) files.push({ path: parameterFilePath(group.path, id), before: repoParameter(id), after: '', removed: true })
    return files
  }, [generated, group.path, group.repoContent, group.openedSetIds, repoParameter])
  const filesChanged = reviewFiles.some(file => file.before !== file.after)
  // Parameter files whose repository version differs from what CloudBlueprint last wrote, until the user chooses what to do.
  const outsideChanges = useMemo(() => (model.parameterSets ?? []).flatMap(set => {
    const file = group.parameterFiles.find(item => item.path === parameterFilePath(group.path, set.id))
    const recorded = model.parameterHashes?.[set.id]
    return file?.content !== undefined && file.contentHash && recorded && recorded !== file.contentHash && !handledOutside.has(set.id) ? [{ setId: set.id, fileName: `${set.id}.bicepparam` }] : []
  }), [model.parameterSets, model.parameterHashes, group.parameterFiles, group.path, handledOutside])
  const importable = useMemo(() => group.parameterFiles.flatMap(file => {
    const stem = file.path.slice(file.path.lastIndexOf('/') + 1).replace(/\.bicepparam$/, '')
    return file.managed === false && file.content !== undefined && !(model.parameterSets ?? []).some(set => set.id === stem) ? [{ path: file.path, fileName: `${stem}.bicepparam` }] : []
  }), [group.parameterFiles, model.parameterSets])
  const preview = useMemo<CanvasPreview | null>(() => proposed ? previewChanges(model, proposed) : null, [model, proposed])
  const issues = useMemo(() => validateCanvas(model, schemas), [model, schemas])
  const errors = issues.filter(issue => issue.level === 'error')
  const warnings = issues.filter(issue => issue.level === 'warning')
  const issueCounts = useMemo(() => {
    const counts = new Map<string, { errors: number; warnings: number }>()
    for (const issue of issues) {
      const count = counts.get(issue.target) ?? { errors: 0, warnings: 0 }
      if (issue.level === 'error') count.errors++
      else count.warnings++
      counts.set(issue.target, count)
    }
    return counts
  }, [issues])
  const dirty = serializeCanvas(model) !== baseline
  const hasChanges = dirty || filesChanged || group.canvasSha === null
  const schemaFor = useCallback((resource: CanvasResource) => schemas.get(schemaKey(resource.module, resource.version)), [schemas])

  useEffect(() => { for (const resource of model.resources) ensureSchema(resource.module, resource.version) }, [model.resources, ensureSchema])
  useEffect(() => {
    onDirtyChange(dirty)
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])

  const selectedResource = selection?.kind === 'resource' ? model.resources.find(resource => resource.id === selection.id) : undefined
  const selectedLink = selection?.kind === 'link' ? model.links.find(link => link.id === selection.id) : undefined
  const viewResource = selectedResource ? viewModel.resources.find(resource => resource.id === selectedResource.id) ?? selectedResource : undefined
  const viewLink = selectedLink ? viewModel.links.find(link => link.id === selectedLink.id) ?? selectedLink : undefined
  const problemSets = useMemo(() => new Set(issues.filter(issue => issue.target.startsWith('parameters:')).map(issue => issue.target.slice('parameters:'.length))), [issues])

  useEffect(() => {
    if (!selectedResource || versionLists.has(selectedResource.module)) return
    versions(selectedResource.module).then(list => setVersionLists(current => new Map(current).set(selectedResource.module, list))).catch(() => undefined)
  }, [selectedResource, versionLists, versions])

  const change = (update: (current: CanvasModel) => CanvasModel) => {
    setModel(current => update(current))
    setReviewing(false)
    setError('')
    setUndoModel(null)
  }

  const codeBase = (key: string) => key === 'template' ? model.customCode : generated.parameterFiles.find(file => file.setId === key)?.content
  const setCodeDraft = (key: string, text: string | null) => setCodeDrafts(current => {
    const next = { ...current }
    if (text === null || text === codeBase(key)) delete next[key]
    else next[key] = text
    return next
  })
  const codeDirty = Object.keys(codeDrafts).length > 0
  function switchView(next: 'canvas' | 'code') {
    if (next === view) return
    if (codeDirty && !window.confirm('Discard the code changes that are not applied to the design?')) return
    setCodeDrafts({})
    setView(next)
    setPalette(false)
    setAssistant(false)
    setReviewing(false)
  }
  function applyParameterCode(setId: string, text: string): ParameterApplied {
    const result = adoptParameterFile(model, setId, text, generated.parameters)
    change(() => result.model)
    return { changed: result.changed, ignored: result.ignored }
  }

  // A local module the template names is another Bicep file of the repository; it is read when its card is opened.
  const loadModules = useCallback(async (path: string) => {
    const response = await fetch(`/api/github/iac?projectId=${encodeURIComponent(group.projectId)}&path=${encodeURIComponent(path)}`, { cache: 'no-store' })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || `Could not read ${path}.`)
    return parseModules(data.content)
  }, [group.projectId])

  const ensureDnsVersion = useCallback(() => {
    if (model.dnsZoneModuleVersion) return
    versions(dnsZoneModule).then(list => setModel(current => current.dnsZoneModuleVersion ? current : { ...current, dnsZoneModuleVersion: list[0] }))
      .catch(() => setError('Could not load the private DNS zone module version. Try again.'))
  }, [model.dnsZoneModuleVersion, versions])

  async function addModule(entry: CatalogEntry) {
    setAdding(entry.module)
    setError('')
    try {
      const [latest] = await versions(entry.module)
      const schema = await ensureSchema(entry.module, latest)
      const base = camel(entry.module.split('/').slice(-1)[0])
      let id = base
      for (let index = 2; model.resources.some(resource => resource.id === id) || id === customNodeId; index++) id = `${base}${index}`
      const count = model.resources.length + (model.customCode.trim() ? 1 : 0)
      const resource: CanvasResource = { id, module: entry.module, version: latest, deploymentName: id, position: { x: 80 + (count % 3) * 340, y: 80 + Math.floor(count / 3) * 200 }, params: {}, ...(model.scope === 'subscription' && model.resourceGroups?.[0] ? { resourceGroup: model.resourceGroups[0].id } : {}) }
      change(current => ({ ...current, resources: [...current.resources, hasParameters(current) && schema ? { ...resource, outputs: defaultOutputs(schema) } : resource] }))
      setSelection({ kind: 'resource', id })
      setPalette(false)
      setNotice(`${entry.title} added. Fill in its required values, then drag from its handle to another card to link them.`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to add the module.')
    } finally {
      setAdding(null)
    }
  }

  function connect(sourceId: string, targetId: string) {
    const source = model.resources.find(resource => resource.id === sourceId)
    const target = model.resources.find(resource => resource.id === targetId)
    if (!source || !target) return
    if (!schemaFor(source) || !schemaFor(target)) {
      setError('Parameter details are still loading for one of these resources. Try linking again in a moment.')
      return
    }
    const options = linkOptions(source, target, schemaFor)
    if (!options.length) {
      setError(`${source.id} and ${target.id} cannot be linked automatically. Supported links: a resource with private endpoint support to a virtual network, an App Service to a virtual network, or a resource with a managed identity to a resource that accepts role assignments.`)
      return
    }
    const existing = model.links.find(link => options.some(option => option.rule === link.rule && option.source === link.source && option.target === link.target))
    const option = options.find(item => !model.links.some(link => link.rule === item.rule && link.source === item.source && link.target === item.target))
    if (!option) {
      if (existing) setSelection({ kind: 'link', id: existing.id })
      return
    }
    const link = createLink(model, option, schemaFor)
    if (link.rule === 'private-endpoint' && link.settings.dns.mode === 'create') ensureDnsVersion()
    change(current => ({ ...current, links: [...current.links, link] }))
    setSelection({ kind: 'link', id: link.id })
    setNotice(`${ruleInfo[link.rule].label} link created. Review its settings in the panel.`)
  }

  function rename(resource: CanvasResource, id: string, deploymentName: string): string | null {
    if (!identifierSchema.safeParse(id).success) return 'Use letters, numbers and underscores, starting with a letter, up to 50 characters.'
    if (!/^[A-Za-z0-9._()-]{1,64}$/.test(deploymentName)) return 'Deployment names can use letters, numbers, periods, underscores, hyphens and parentheses, up to 64 characters.'
    if (id !== resource.id && model.resources.some(item => item.id.toLowerCase() === id.toLowerCase())) return 'Another resource already uses that identifier.'
    change(current => renameResourceValues({
      ...current,
      resources: current.resources.map(item => item.id === resource.id ? { ...item, id, deploymentName } : item),
      links: current.links.map(link => ({ ...link, source: link.source === resource.id ? id : link.source, target: link.target === resource.id ? id : link.target })),
    }, resource.id, id))
    setSelection({ kind: 'resource', id })
    return null
  }

  async function runCheck() {
    const content = generated.content
    setCheck({ status: 'running' })
    try {
      const response = await fetch('/api/iac/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ canvas: model }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Validation could not be completed.')
      setCheck({ ...data, content })
    } catch (failure) {
      setCheck({ status: 'error', message: failure instanceof Error ? failure.message : 'Validation could not be completed.', content })
    }
  }

  function openReview() {
    setReviewing(true)
    setSelection(null)
    setPalette(false)
    if (!check || check.status === 'running' || check.content !== generated.content) runCheck()
  }

  const parameterShas = useMemo(() => {
    const ids = new Set([...group.openedSetIds, ...(model.parameterSets ?? []).map(set => set.id)])
    return Object.fromEntries(Array.from(ids, id => [parameterFilePath(group.path, id), group.parameterFiles.find(file => file.path === parameterFilePath(group.path, id))?.sha ?? null]))
  }, [group.openedSetIds, group.parameterFiles, group.path, model.parameterSets])

  async function upgrade() {
    setError('')
    const loaded = await Promise.all(model.resources.map(resource => ensureSchema(resource.module, resource.version)))
    const lookup = new Map(model.resources.flatMap((resource, index) => loaded[index] ? [[schemaKey(resource.module, resource.version), loaded[index]] as const] : []))
    change(current => upgradeToParameters(current, resource => lookup.get(schemaKey(resource.module, resource.version))))
    setActiveSetId('default')
    setNotice('Parameters are on. Each value now lives in a parameter file, and the template declares parameters, variables and outputs. Review the changes before saving.')
  }

  const repoFile = (path: string) => group.parameterFiles.find(file => file.path === path)
  const summary = (name: string, result: { changed: string[]; ignored: Array<{ name: string; reason: string }> }) =>
    `${result.changed.length ? `Took ${result.changed.length} value${result.changed.length === 1 ? '' : 's'} from ${name}.` : `${name} has no new values.`}${result.ignored.length ? ` Left alone: ${result.ignored.slice(0, 4).map(item => `${item.name} ${item.reason}`).join('; ')}${result.ignored.length > 4 ? `; and ${result.ignored.length - 4} more` : ''}.` : ''}`

  function adopt(setId: string) {
    const file = repoFile(parameterFilePath(group.path, setId))
    if (!file?.content) return
    const result = adoptParameterFile(model, setId, file.content, generated.parameters)
    change(() => result.model)
    setHandledOutside(current => new Set(current).add(setId))
    setNotice(summary(`${setId}.bicepparam`, result))
  }

  function importFile(path: string) {
    const file = repoFile(path)
    if (!file?.content) return
    const stem = path.slice(path.lastIndexOf('/') + 1).replace(/\.bicepparam$/, '')
    const reserved = group.parameterFiles.map(item => item.path.slice(item.path.lastIndexOf('/') + 1).replace(/\.bicepparam$/, '')).filter(name => name !== stem)
    const result = importParameterFile(model, { name: stem, text: file.content, declared: generated.parameters, reserved })
    change(() => result.model)
    setActiveSetId(result.id)
    setHandledOutside(current => new Set(current).add(result.id))
    setNotice(summary(`${stem}.bicepparam`, result))
  }

  async function save() {
    const prompt = `Open a pull request into ${group.branch} with ${group.bicepSha === null && group.canvasSha === null ? 'the new' : 'the updated'} ${group.path}, ${generated.parameterFiles.length ? `${generated.parameterFiles.length} parameter file${generated.parameterFiles.length === 1 ? '' : 's'} ` : ''}and its canvas file? ${role === 'admin' ? 'A project admin reviews and merges it.' : 'A project admin must approve it before it is merged.'} Nothing is deployed.`
    if (!window.confirm(prompt)) return
    setSaving(true)
    setError('')
    try {
      let response: Response
      let data: { error?: string } & Partial<SaveResult>
      try {
        response = await fetch('/api/github/iac', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId: group.projectId, path: group.path, canvas: model, bicepSha: group.bicepSha, canvasSha: group.canvasSha, parameterShas,  repositoryId: group.repositoryId, installationId: group.installationId, branch: group.branch }),
        })
        data = await response.json()
      } catch {
        throw new Error('GitHub did not confirm the save. Check the repository branches before retrying.')
      }
      if (!response.ok || !data.branch || !data.pullRequestUrl || !data.pullRequestNumber) throw new Error(data.error || 'GitHub did not confirm the pull request. Check the repository on GitHub before retrying.')
      setSaved({ branch: data.branch, pullRequestUrl: data.pullRequestUrl, pullRequestNumber: data.pullRequestNumber })
      onSubmitted?.()
      setBaseline(serializeCanvas(model))
      setReviewing(false)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save the group.')
    } finally {
      setSaving(false)
    }
  }

  const issueTargetLabel = (issue: CanvasIssue) => issue.target === 'custom' ? 'Custom Bicep' : issue.target === 'dns' ? 'Private DNS' : issue.target.startsWith('parameters:') ? `Parameter file ${model.parameterSets?.find(set => set.id === issue.target.slice(11))?.name ?? ''}` : issue.target
  const selectIssue = (issue: CanvasIssue) => {
    if (model.resources.some(resource => resource.id === issue.target)) setSelection({ kind: 'resource', id: issue.target })
    else if (model.links.some(link => link.id === issue.target)) setSelection({ kind: 'link', id: issue.target })
    else if (issue.target === 'custom') setSelection({ kind: 'custom', id: customNodeId })
    else if (issue.target.startsWith('parameters:')) setActiveSetId(issue.target.slice('parameters:'.length))
    setReviewing(false)
  }
  const alternativesFor = (link: CanvasLink): LinkOption[] => {
    const source = model.resources.find(resource => resource.id === link.source)
    const target = model.resources.find(resource => resource.id === link.target)
    return source && target ? linkOptions(source, target, schemaFor).filter(option => option.rule === link.rule || !model.links.some(item => item.rule === option.rule && item.source === option.source && item.target === option.target)) : []
  }
  const checkCurrent = check && check.status !== 'running' && check.content === generated.content
  const checkBlocks = checkCurrent && (check.status === 'failed' || check.status === 'error')
  const busy = saving

  return (
    <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <button type="button" onClick={onClose} disabled={busy} className="flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline dark:text-blue-400"><ArrowLeft className="h-4 w-4" /> All groups</button>
          <h3 className="mt-2 break-all text-lg font-semibold">{group.path}</h3>
          <p className="text-xs text-slate-500">{dirty ? 'Unsaved canvas changes' : saved ? `Pull request #${saved.pullRequestNumber} opened` : hasChanges ? 'Ready to save' : 'In sync with GitHub'} · {model.resources.length} resources · {model.links.length} links · base branch {group.branch}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy || view === 'code'} onClick={() => { setPalette(true); setAssistant(false); setSelection(null); setReviewing(false) }}><Plus className="mr-2 h-4 w-4" /> Add resource</Button>
          <Button type="button" variant="outline" disabled={busy || view === 'code' || !!preview || model.resources.length < 2} onClick={() => { const previous = model; change(current => autoArrange(current)); setUndoModel(previous); setNotice('Resources rearranged by their links.') }}><LayoutGrid className="mr-2 h-4 w-4" /> Auto-arrange</Button>
          <Button type="button" variant="outline" disabled={busy || view === 'code'} onClick={() => { setAssistant(true); setPalette(false); setSelection(null); setReviewing(false) }}><Sparkles className="mr-2 h-4 w-4 text-violet-600" /> Ask AI</Button>
          <Button type="button" variant="outline" disabled={busy || check?.status === 'running'} onClick={runCheck}>
            {check?.status === 'running' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />} Check Bicep
          </Button>
          <Button type="button" disabled={busy || !hasChanges || errors.length > 0 || !driftAccepted || outsideChanges.length > 0 || codeDirty} onClick={openReview}><GitPullRequest className="mr-2 h-4 w-4" /> Review and save</Button>
        </div>
      </div>

      {initial.drift === 'changed' && !driftAccepted && (
        <div role="alert" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" /> {fileName} changed outside CloudBlueprint</p>
          <p className="mt-1">The file on {group.branch} no longer matches what this canvas last generated. Choose which version to continue from. The review shows exactly what will change before anything is saved.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => setDriftAccepted(true)}>Keep the canvas design</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => {
              const imported = importBicep(group.repoContent)
              setModel(imported.model)
              setSelection(null)
              setDriftAccepted(true)
              setNotice(`Started from the current ${fileName}. ${imported.imported} resources were placed on the canvas; the rest is kept as custom Bicep.`)
            }}>Start from current {fileName}</Button>
          </div>
        </div>
      )}
      {notice && (
        <div role="status" className="mt-4 flex flex-wrap items-center gap-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-900 dark:bg-blue-950 dark:text-blue-100">
          <span className="min-w-0 flex-1">{notice}</span>
          {undoModel && <Button type="button" size="sm" variant="outline" onClick={() => { setModel(undoModel); setUndoModel(null); setSelection(null); setNotice('Assistant changes undone.') }}>Undo</Button>}
        </div>
      )}
      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
      {saved && (
        <div role="status" className="mt-4 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
          <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4" /> Pull request #{saved.pullRequestNumber} opened for review</p>
          <p className="mt-1">{role === 'admin' ? 'Approve and merge it under Changes for review above.' : 'A project admin will review it.'} <a className="inline-flex items-center gap-1 font-medium underline" href={saved.pullRequestUrl} target="_blank" rel="noopener noreferrer">View it on GitHub <ExternalLink className="h-3 w-3" /></a></p>
          <p className="mt-1 text-xs">This group keeps showing {group.branch} until the pull request is merged. Saving again opens a new pull request with the full current design. Nothing was deployed.</p>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
        <button type="button" onClick={() => setShowIssues(value => !value)} aria-expanded={showIssues} className={`rounded-full px-3 py-1 font-semibold ${errors.length ? 'bg-red-100 text-red-800' : 'bg-emerald-100 text-emerald-800'}`}>
          {errors.length ? `${errors.length} to fix` : 'No blocking issues'}{warnings.length ? ` · ${warnings.length} to check` : ''}
        </button>
        <span className="flex items-center gap-1 text-slate-500"><Link2 className="h-3.5 w-3.5" /> Drag from a card’s handle to another card to link them.</span>
      </div>
      {showIssues && issues.length > 0 && (
        <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2 text-xs dark:border-slate-700">
          {issues.map((issue, index) => (
            <li key={index}><button type="button" onClick={() => selectIssue(issue)} className="text-left hover:underline">
              <span className={issue.level === 'error' ? 'font-semibold text-red-700 dark:text-red-400' : 'font-semibold text-amber-700 dark:text-amber-400'}>{issueTargetLabel(issue)}:</span> {issue.message}
            </button></li>
          ))}
        </ul>
      )}

      {!parametersOn && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100">
          <p className="min-w-0 flex-1"><span className="font-semibold">Upgrade to parameters.</span> Today every value is written inside the template. Upgrading adds parameters, variables and outputs to <span className="font-mono">main.bicep</span> and moves the values into parameter files, so one template can serve several environments.</p>
          <Button type="button" size="sm" onClick={upgrade} disabled={busy}>Upgrade to parameters</Button>
        </div>
      )}
      <div role="group" aria-label="View" className="mt-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm dark:border-slate-600 dark:bg-slate-900">
          {(['canvas', 'code'] as const).map(mode => (
            <button key={mode} type="button" aria-pressed={view === mode} disabled={busy} onClick={() => switchView(mode)}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${view === mode ? 'bg-blue-600 text-white' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>
              {mode === 'canvas' ? <LayoutGrid aria-hidden="true" className="h-4 w-4" /> : <FileCode2 aria-hidden="true" className="h-4 w-4" />}{mode === 'canvas' ? 'Canvas' : 'Code'}
            </button>
          ))}
        </div>
        {view === 'code' && <p className="text-xs text-slate-500">Edit the template and parameter files as code. Applied changes are part of the same design as the canvas.</p>}
      </div>
      {view === 'code' ? (
        <CodeView fileName={fileName} generated={generated} customCode={model.customCode} customIssues={issues.filter(issue => issue.target === 'custom').map(issue => issue.message)} disabled={busy}
          drafts={codeDrafts} onDraft={setCodeDraft} onApplyTemplate={text => change(current => ({ ...current, customCode: text }))} onApplyParameters={applyParameterCode} />
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
          <IacCanvas model={preview?.model ?? model} groupPath={group.path} loadModules={loadModules} selection={preview ? null : selection} issueCounts={preview ? new Map() : issueCounts} disabled={busy || !!preview} marks={preview ?? undefined}
            onSelect={next => { setSelection(next); if (next) { setPalette(false); setAssistant(false); setReviewing(false) } }}
            onMove={(id, position) => change(current => id === customNodeId ? { ...current, customPosition: position } : { ...current, resources: current.resources.map(resource => resource.id === id ? { ...resource, position } : resource) })}
            onConnect={connect} />
          <fieldset disabled={busy} aria-label="Details panel" className="h-[560px] min-w-0 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-950">
            {assistant ? (
              <AssistantPanel projectId={group.projectId} model={model} onPreview={setProposed} onClose={() => setAssistant(false)}
                onApply={(canvas, summary) => {
                  const previous = model
                  change(() => ({ ...canvas, generatedHash: previous.generatedHash }))
                  setUndoModel(previous)
                  setSelection(null)
                  setNotice(`Applied the assistant’s changes. ${summary.split('\n')[0].slice(0, 200)}`)
                }} />
            ) : palette ? (
              <ResourcePalette avm={avm} adding={adding} onAdd={addModule} onClose={() => setPalette(false)} />
            ) : selectedResource ? (
              <ResourceForm
                key={selectedResource.id}
                resource={viewResource ?? selectedResource}
                resourceGroups={model.scope === 'subscription' ? viewModel.resourceGroups ?? [] : undefined}
                onResourceGroup={resourceGroup => change(current => ({ ...current, resources: current.resources.map(resource => resource.id === selectedResource.id ? { ...resource, resourceGroup } : resource) }))}
                parametersEnabled={parametersOn}
                parameterFileName={parametersOn ? activeSet?.name : undefined}
                schema={schemaFor(selectedResource)}
                schemaError={schemaErrors.get(schemaKey(selectedResource.module, selectedResource.version))}
                versions={versionLists.get(selectedResource.module) ?? null}
                issues={issues.filter(issue => issue.target === selectedResource.id)}
                managed={linkManagedParameters(model, selectedResource.id)}
                onChange={params => change(current => {
                  if (!hasParameters(current)) return { ...current, resources: current.resources.map(resource => resource.id === selectedResource.id ? { ...resource, params } : resource) }
                  const view = applySet(current, activeSet?.id, generated.parameters).resources.find(resource => resource.id === selectedResource.id)?.params ?? {}
                  let next = current
                  for (const name of Array.from(new Set([...Object.keys(view), ...Object.keys(params)]))) {
                    if (JSON.stringify(view[name]) !== JSON.stringify(params[name])) {
                      next = commitResourceParameter(next, selectedResource.id, name, params[name], activeSet?.id, {
                        declared: generated.parameters,
                        defaultOf: (resourceId, parameter) => { const owner = next.resources.find(item => item.id === resourceId); const details = owner ? schemaFor(owner) : undefined; return moduleDefault(details?.parameters.find(item => item.name === parameter)) },
                      })
                    }
                  }
                  return next
                })}
                onOutputs={outputs => change(current => ({ ...current, resources: current.resources.map(resource => resource.id === selectedResource.id ? { ...resource, outputs } : resource) }))}
                onRename={(id, deploymentName) => rename(selectedResource, id, deploymentName)}
                onVersion={version => { ensureSchema(selectedResource.module, version); change(current => ({ ...current, resources: current.resources.map(resource => resource.id === selectedResource.id ? { ...resource, version } : resource) })) }}
                onRemove={() => {
                  if (!window.confirm(`Remove ${selectedResource.id} and its links from the canvas?`)) return
                  change(current => {
                    const gone = current.links.filter(link => link.source === selectedResource.id || link.target === selectedResource.id)
                    const cleaned = gone.reduce((model, link) => removeLinkValues(model, link.id), removeResourceValues(current, selectedResource.id))
                    return { ...cleaned, resources: current.resources.filter(resource => resource.id !== selectedResource.id), links: current.links.filter(link => link.source !== selectedResource.id && link.target !== selectedResource.id) }
                  })
                  setSelection(null)
                }}
                onClose={() => setSelection(null)}
                onRetrySchema={() => ensureSchema(selectedResource.module, selectedResource.version)}
              />
            ) : selectedLink ? (
              <LinkPanel
                key={selectedLink.id}
                link={viewLink ?? selectedLink}
                model={viewModel}
                parameterFileName={parametersOn ? activeSet?.name : undefined}
                alternatives={alternativesFor(selectedLink)}
                schemaFor={id => { const resource = model.resources.find(item => item.id === id); return resource ? schemaFor(resource) : undefined }}
                issues={issues.filter(issue => issue.target === selectedLink.id)}
                onChange={link => change(current => hasParameters(current) ? commitLink(current, link, activeSet?.id) : { ...current, links: current.links.map(item => item.id === selectedLink.id ? link : item) })}
                onChangeRule={option => {
                  const remaining = { ...model, links: model.links.filter(item => item.id !== selectedLink.id) }
                  const link = createLink(remaining, option, schemaFor)
                  if (link.rule === 'private-endpoint' && link.settings.dns.mode === 'create') ensureDnsVersion()
                  change(current => ({ ...removeLinkValues(current, selectedLink.id), links: [...current.links.filter(item => item.id !== selectedLink.id), link] }))
                  setSelection({ kind: 'link', id: link.id })
                }}
                onRemove={() => { change(current => ({ ...removeLinkValues(current, selectedLink.id), links: current.links.filter(item => item.id !== selectedLink.id) })); setSelection(null) }}
                onClose={() => setSelection(null)}
                onNeedDnsVersion={ensureDnsVersion}
              />
            ) : selection?.kind === 'custom' ? (
              <div className="space-y-3">
                <h4 className="flex items-center gap-2 font-semibold"><FileCode2 className="h-4 w-4" /> Custom Bicep</h4>
                <p className="text-xs text-slate-600 dark:text-slate-400">Bicep that the canvas does not manage is kept exactly as written and added after the generated modules. It can reference canvas resources by their identifiers.</p>
                <label htmlFor="custom-code" className="sr-only">Custom Bicep</label>
                <textarea id="custom-code" rows={20} spellCheck={false} value={model.customCode}
                  onChange={event => { const customCode = event.target.value; change(current => ({ ...current, customCode })) }}
                  className="w-full rounded-md border border-slate-300 bg-white p-2 font-mono text-xs dark:border-slate-600 dark:bg-slate-900" />
                {issues.filter(issue => issue.target === 'custom').map((issue, index) => <p key={index} className="text-xs font-medium text-red-700 dark:text-red-400">{issue.message}</p>)}
              </div>
            ) : (
              <div className="space-y-4 text-sm">
                <h4 className="font-semibold">Design this group</h4>
                <ol className="list-decimal space-y-2 pl-5 text-slate-600 dark:text-slate-300">
                  <li>Choose <strong>Add resource</strong> to search all Azure Verified Modules and patterns.</li>
                  <li>Select a card to fill in its required values. Advanced settings are optional.</li>
                  <li>Drag from one card’s handle to another to link them.</li>
                  <li>Choose <strong>Review and save</strong> to check the Bicep and open a pull request for an admin to approve.</li>
                </ol>
                {parametersOn && <ScopePanel model={model} onChange={change} />}
                <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-900">
                  <p className="font-semibold">Supported links</p>
                  <p><span className="font-medium text-teal-700">Private endpoint</span>: Storage, Key Vault, App Service and other resources with private endpoint support, to a virtual network. Creates the subnet and private DNS zone if needed.</p>
                  <p><span className="font-medium text-teal-700">VNet integration</span>: App Service or Function App to a virtual network, using a delegated subnet.</p>
                  <p><span className="font-medium text-violet-700">Managed identity access</span>: a resource with a managed identity to a resource it needs access to, such as App Service to Key Vault.</p>
                </div>
              </div>
            )}
          </fieldset>
        </div>
      )}

      {parametersOn && activeSet && (
        <ParametersPanel model={model} groupPath={group.path} declared={generated.parameters} activeId={activeSet.id} disabled={busy} problems={problemSets}
          outside={outsideChanges} importable={importable} compactResources={generated.compactResources ?? []}
          onSelect={setActiveSetId}
          onAdd={input => {
            const reserved = group.parameterFiles.map(file => file.path.slice(file.path.lastIndexOf('/') + 1).replace(/\.bicepparam$/, ''))
            const result = addParameterSet(model, { ...input, reserved, declared: generated.parameters })
            change(() => result.model)
            setActiveSetId(result.id)
            setNotice(`Created ${result.id}.bicepparam with a copy of ${input.fromId}.bicepparam’s values. Change anything that differs for this environment.`)
          }}
          onRename={(id, input) => {
            const reserved = group.parameterFiles.map(file => file.path.slice(file.path.lastIndexOf('/') + 1).replace(/\.bicepparam$/, ''))
            const result = renameParameterSet(model, id, { ...input, reserved })
            change(() => result.model)
            setActiveSetId(result.id)
          }}
          onMakePrimary={id => { change(current => makePrimary(current, id, generated.parameters)); setActiveSetId(id); setNotice(`${id}.bicepparam is now the primary file. The canvas, checks and assistant use its values; every file keeps its own values.`) }}
          onDelete={id => { const result = deleteParameterSet(model, id, generated.parameters); change(() => result); setActiveSetId(result.parameterSets?.[0]?.id ?? ''); setNotice(`${id}.bicepparam removed. It is deleted from the repository when you save.`) }}
          onEdit={(setId, item, value) => change(current => setParameterValue(current, setId, item, value))}
          onAdopt={adopt}
          onKeep={setId => setHandledOutside(current => new Set(current).add(setId))}
          onImport={importFile} />
      )}

      {reviewing && (
        <section aria-labelledby="review-heading" className="mt-4 space-y-4 rounded-xl border border-blue-200 bg-blue-50/50 p-4 dark:border-blue-900 dark:bg-slate-950">
          <div>
            <h4 id="review-heading" className="font-semibold">Review before saving</h4>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">CloudBlueprint will create a new branch with <span className="font-mono">{group.path}</span>{generated.parameterFiles.length ? `, ${generated.parameterFiles.length} parameter file${generated.parameterFiles.length === 1 ? '' : 's'}` : ''} and its canvas file, then open a pull request into <strong>{group.branch}</strong>. Nothing is deployed.</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3 text-sm dark:border-slate-700 dark:bg-slate-900">
            {(!check || check.status === 'running' || !checkCurrent) && <p className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Compiling the Bicep with the published modules...</p>}
            {checkCurrent && check.status === 'passed' && <p className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="h-4 w-4" /> Bicep compiled successfully{check.diagnostics.length ? ` with ${check.diagnostics.length} linter note${check.diagnostics.length === 1 ? '' : 's'}` : ''}.</p>}
            {checkCurrent && check.status === 'failed' && <p className="font-semibold text-red-700 dark:text-red-400">Bicep reported errors. Fix them before saving.</p>}
            {checkCurrent && (check.status === 'skipped' || check.status === 'unavailable') && <p className="text-amber-800 dark:text-amber-300">Compile check not run: {check.reason}</p>}
            {checkCurrent && check.status === 'error' && <p className="text-red-700 dark:text-red-400">{check.message} <button type="button" className="font-medium underline" onClick={runCheck}>Try again</button></p>}
            {checkCurrent && (check.status === 'passed' || check.status === 'failed') && check.diagnostics.length > 0 && (
              <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs">
                {check.diagnostics.map((item, index) => (
                  <li key={index} className={item.level === 'error' ? 'text-red-700 dark:text-red-400' : 'text-amber-800 dark:text-amber-300'}>
                    {item.target ? <button type="button" className="font-semibold underline" onClick={() => selectIssue({ target: item.target ?? '', level: 'error', message: item.message })}>{item.file ?? (item.target === 'custom' ? 'Custom Bicep' : item.target)}</button> : <span className="font-semibold">Line {item.line}</span>}: {item.code} {item.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {reviewFiles.map(file => {
            const lines = file.removed ? null : file.before ? diffLines(file.before, file.after) : null
            return (
              <div key={file.path}>
                <h5 className="mb-1 flex flex-wrap items-center gap-2 text-sm font-medium"><span className="font-mono">{file.path}</span>
                  <span className={`rounded px-1.5 text-[10px] font-semibold uppercase ${file.removed ? 'bg-red-100 text-red-800' : !file.before ? 'bg-emerald-100 text-emerald-800' : file.before === file.after ? 'bg-slate-200 text-slate-700' : 'bg-amber-100 text-amber-800'}`}>
                    {file.removed ? 'deleted' : !file.before ? 'new file' : file.before === file.after ? 'unchanged' : 'changed'}
                  </span></h5>
                {file.removed ? <p className="text-xs text-slate-500">This parameter file is deleted from the repository.</p> : file.before === file.after ? null : lines ? (
                  <pre tabIndex={0} aria-label={`Changes to ${file.path}`} className="max-h-72 overflow-auto rounded-lg border bg-white p-2 text-xs dark:bg-slate-900">
                    {lines.map((line, index) => (
                      <div key={index} className={line.kind === 'add' ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' : line.kind === 'remove' ? 'bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-200' : 'text-slate-500'}>
                        {line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '- ' : '  '}{line.text}
                      </div>
                    ))}
                  </pre>
                ) : (
                  <pre tabIndex={0} aria-label={`New file ${file.path}`} className="max-h-72 overflow-auto rounded-lg border bg-white p-2 text-xs dark:bg-slate-900">{file.after}</pre>
                )}
              </div>
            )
          })}
          <p className="text-xs text-slate-500">The canvas file <span className="font-mono">.cloudblueprint/groups/{group.path}.canvas.json</span> is saved alongside them with layout, links, parameter file values and module versions. Secure values are never saved; each parameter file reads them from environment variables.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={save} disabled={saving || !checkCurrent || !!checkBlocks || errors.length > 0}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <GitPullRequest className="mr-2 h-4 w-4" />} {saving ? 'Saving...' : 'Open pull request'}
            </Button>
            <Button type="button" variant="outline" onClick={() => setReviewing(false)} disabled={saving}>Keep editing</Button>
          </div>
        </section>
      )}
    </div>
  )
}
