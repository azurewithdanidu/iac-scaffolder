'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, ExternalLink, GitPullRequest, Lock, RefreshCw, Sparkles, Undo2 } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { JsonValue } from '@/lib/canvas/model'
import type { LandingZoneProject } from '@/lib/project-store'
import type { TemplateComponent, TemplateParameter } from '@/lib/landing-zone/template'
import { PullRequests } from '@/app/projects/[projectId]/pull-requests'
import { LandingZoneAssistant, type ProposedChange } from './landing-zone-assistant'
import { LandingZoneCanvas } from './landing-zone-canvas'

interface ParameterRow { name: string; value: JsonValue; editable: boolean; reason?: string; declared: TemplateParameter | null }
interface ParameterFile { path: string; sha: string; template: string | null; using: string | null; error: string | null; params: ParameterRow[] }
interface Loaded {
  repository: { fullName: string; branch: string; repositoryId: number; installationId: number }
  empty: boolean
  truncated: boolean
  templates: Array<{ path: string; sha: string; components: TemplateComponent[]; parameters: TemplateParameter[] }>
  files: ParameterFile[]
}
type Edits = Record<string, Record<string, JsonValue>>

const setupMessages: Record<string, string> = {
  'landing-zone-not-linked': 'An organization owner needs to link the landing zone repository from the organization page.',
  'github-app-key-missing': 'An administrator must add the GitHub App ID and private key on the server before the landing zone can be used.',
  'repository-unavailable': 'The landing zone repository is unavailable or the GitHub App no longer has access to it.',
}
const kindOf = (value: JsonValue) => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
const show = (value: JsonValue) => { const text = JSON.stringify(value); return text.length > 90 ? `${text.slice(0, 87)}...` : text }

// One editable value. Text, numbers and true/false have their own inputs; lists, objects and null are edited as JSON.
// A value keeps its kind, because the server only accepts a value of the same kind.
function ValueEditor({ row, value, onChange, onInvalid }: { row: ParameterRow; value: JsonValue; onChange: (value: JsonValue) => void; onInvalid: (invalid: boolean) => void }) {
  const kind = kindOf(row.value)
  const [text, setText] = useState(() => kind === 'number' ? String(value) : JSON.stringify(value, null, 2))
  const [problem, setProblem] = useState('')
  const label = `Value of ${row.name}`
  if (kind === 'string') return <Input aria-label={label} value={value as string} onChange={event => onChange(event.target.value)} />
  if (kind === 'boolean') {
    return (
      <select aria-label={label} value={String(value)} onChange={event => onChange(event.target.value === 'true')} className="h-10 rounded-md border border-slate-300 bg-white px-3 text-sm dark:border-slate-600 dark:bg-slate-950">
        <option value="true">true</option><option value="false">false</option>
      </select>
    )
  }
  if (kind === 'number') {
    return (
      <div>
        <Input aria-label={label} inputMode="numeric" value={text} aria-invalid={!!problem}
          onChange={event => {
            setText(event.target.value)
            const next = Number(event.target.value)
            const valid = /^-?\d+$/.test(event.target.value) && Number.isSafeInteger(next)
            setProblem(valid ? '' : 'Enter a whole number.'); onInvalid(!valid)
            if (valid) onChange(next)
          }} />
        {problem && <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">{problem}</p>}
      </div>
    )
  }
  return (
    <div>
      <textarea aria-label={label} value={text} rows={Math.min(10, Math.max(3, text.split('\n').length))} spellCheck={false} aria-invalid={!!problem}
        onChange={event => {
          setText(event.target.value)
          try {
            const next = JSON.parse(event.target.value) as JsonValue
            if (kind !== 'null' && kindOf(next) !== kind) throw new Error(`This value must stay ${kind === 'array' ? 'a list' : 'an object'}.`)
            setProblem(''); onInvalid(false); onChange(next)
          } catch (failure) {
            setProblem(failure instanceof Error && !(failure instanceof SyntaxError) ? failure.message : 'Enter valid JSON.'); onInvalid(true)
          }
        }}
        className="w-full rounded-md border border-slate-300 bg-white p-2 font-mono text-xs dark:border-slate-600 dark:bg-slate-950" />
      {problem && <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">{problem}</p>}
    </div>
  )
}

export function LandingZoneWorkspace({ project }: { project: LandingZoneProject }) {
  const endpoint = `/api/landing-zones/${project.id}`
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState('')
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<string | null>(null)
  const [templateFilter, setTemplateFilter] = useState<string | null>(null)
  const [edits, setEdits] = useState<Edits>({})
  const [invalid, setInvalid] = useState<Set<string>>(new Set())
  const [reviewing, setReviewing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<{ url: string; number: number } | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  // Bumped on every revert so the value editors start again from the original value.
  const [resetKey, setResetKey] = useState(0)
  const [assistantOpen, setAssistantOpen] = useState(false)

  // A local module on the diagram is another Bicep file of the repository; it is read when its card is opened.
  const loadModules = useCallback(async (path: string) => {
    const response = await fetch(`${endpoint}/source?path=${encodeURIComponent(path)}`, { cache: 'no-store' })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || `Could not read ${path}.`)
    return body.modules as TemplateComponent[]
  }, [endpoint])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    setCode('')
    try {
      const response = await fetch(endpoint, { cache: 'no-store' })
      const body = await response.json()
      if (!response.ok) { setCode(body.code ?? ''); throw new Error(setupMessages[body.code] ?? body.error ?? 'Unable to load the landing zone.') }
      setData(body)
      setSelected(current => current && body.files.some((file: ParameterFile) => file.path === current) ? current : body.files[0]?.path ?? null)
    } catch (failure) {
      setData(null)
      setError(failure instanceof Error ? failure.message : 'Unable to load the landing zone.')
    } finally {
      setLoading(false)
    }
  }, [endpoint])
  useEffect(() => { load() }, [load])

  const files = useMemo(() => (data?.files ?? []).filter(file => !templateFilter || file.template === templateFilter), [data, templateFilter])
  const file = data?.files.find(item => item.path === selected) ?? null
  const changedFiles = useMemo(() => Object.entries(edits).filter(([, values]) => Object.keys(values).length), [edits])
  const changeCount = changedFiles.reduce((total, [, values]) => total + Object.keys(values).length, 0)
  const dirty = changeCount > 0

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // A value equal to the one in the repository is not a change.
  const withValue = (current: Edits, path: string, row: ParameterRow, value: JsonValue): Edits => {
    const forFile = { ...(current[path] ?? {}) }
    if (JSON.stringify(value) === JSON.stringify(row.value)) delete forFile[row.name]
    else forFile[row.name] = value
    return { ...current, [path]: forFile }
  }
  const setValue = (path: string, row: ParameterRow, value: JsonValue) => setEdits(current => withValue(current, path, row, value))

  // Values proposed by the assistant join the person's own changes, where they can be edited or reverted like any other.
  function stage(changes: ProposedChange[]) {
    if (!data) return
    setEdits(current => changes.reduce((edits, change) => {
      const row = data.files.find(item => item.path === change.path)?.params.find(item => item.name === change.name)
      return row?.editable ? withValue(edits, change.path, row, change.value) : edits
    }, current))
    setResetKey(value => value + 1)
    if (changes[0]) setSelected(changes[0].path)
  }
  function revert(path: string, name: string) {
    setResetKey(value => value + 1)
    setEdits(current => { const forFile = { ...(current[path] ?? {}) }; delete forFile[name]; return { ...current, [path]: forFile } })
    setInvalid(current => { const next = new Set(current); next.delete(`${path}\u0000${name}`); return next })
  }
  const flag = (path: string, name: string) => (bad: boolean) => setInvalid(current => {
    const key = `${path}\u0000${name}`
    if (current.has(key) === bad) return current
    const next = new Set(current)
    if (bad) next.add(key); else next.delete(key)
    return next
  })

  async function save() {
    if (!data) return
    setSaving(true)
    setError('')
    try {
      const response = await fetch(endpoint, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repositoryId: data.repository.repositoryId, installationId: data.repository.installationId, branch: data.repository.branch,
          edits: changedFiles.map(([path, values]) => ({ path, sha: data.files.find(item => item.path === path)?.sha, changes: Object.entries(values).map(([name, value]) => ({ name, value })) })),
        }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'The pull request could not be opened.')
      setSaved({ url: body.pullRequestUrl, number: body.pullRequestNumber })
      setEdits({})
      setInvalid(new Set())
      setReviewing(false)
      setRefreshKey(value => value + 1)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The pull request could not be opened.')
    } finally {
      setSaving(false)
    }
  }

  const rowsByFile = (path: string) => data?.files.find(item => item.path === path)?.params ?? []
  const isAdmin = project.role === 'admin'

  return (
    <AppShell landingZone={project} canLeave={() => !dirty || window.confirm('Discard unsaved parameter changes?')}>
      <main className="w-full px-6 py-8 lg:px-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">{project.organizationName}</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">{project.name}</h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-300">
              The landing zone is shown read-only. You can change the values in its parameter files and propose them as a pull request; Bicep templates cannot be changed here. {isAdmin ? 'You can approve pull requests.' : 'A landing zone admin approves them.'}
            </p>
            {data && <p className="mt-1 text-xs text-slate-500">Repository <span className="font-mono">{data.repository.fullName}</span> · branch <span className="font-mono">{data.repository.branch}</span></p>}
          </div>
          <Button type="button" variant="outline" onClick={() => { if (!dirty || window.confirm('Reloading discards unsaved parameter changes. Continue?')) { setEdits({}); setInvalid(new Set()); load() } }} disabled={loading}><RefreshCw className="mr-2 h-4 w-4" /> Refresh</Button>
        </div>

        {loading && <p role="status" className="mt-6 text-sm text-slate-500">Loading the landing zone...</p>}
        {error && <p role="alert" className="mt-6 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{error}{code === 'landing-zone-not-linked' && isAdmin ? <> <Link href={`/organizations/${project.organizationId}`} className="font-medium underline">Open the organization</Link>.</> : null}</p>}
        {saved && (
          <p role="status" className="mt-6 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            Pull request #{saved.number} was opened. A landing zone admin needs to approve it before it reaches the repository.{' '}
            <a href={saved.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium underline">View on GitHub <ExternalLink aria-hidden="true" className="h-3 w-3" /></a>
          </p>
        )}
        {data?.empty && <p role="status" className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">The landing zone repository is empty. Add its first commit on GitHub.</p>}
        {data?.truncated && <p role="status" className="mt-6 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"><AlertTriangle aria-hidden="true" className="h-4 w-4" /> The repository has more parameter files or templates than are shown here.</p>}

        {data && !data.empty && (
          <>
            <section aria-labelledby="lz-components" className="mt-6">
              <h2 id="lz-components" className="text-lg font-semibold">Components</h2>
              <p className="mb-3 mt-1 text-sm text-slate-600 dark:text-slate-300">The modules each template deploys, with arrows between modules that depend on or read from each other. Open a module for its details; a local module also shows the modules inside its own file. Select a template to show only its parameter files.</p>
              <LandingZoneCanvas templates={data.templates} selected={templateFilter} onSelect={setTemplateFilter} loadModules={loadModules} />
            </section>

            <section aria-labelledby="lz-parameters" className="mt-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="lz-parameters" className="text-lg font-semibold">Parameter files</h2>
                <Button type="button" size="sm" variant="outline" aria-expanded={assistantOpen} onClick={() => setAssistantOpen(open => !open)}><Sparkles className="mr-2 h-4 w-4" /> Ask AI</Button>
                {templateFilter && <Button type="button" size="sm" variant="outline" onClick={() => setTemplateFilter(null)}>Showing {templateFilter} · show all</Button>}
              </div>
              {assistantOpen && <LandingZoneAssistant projectId={project.id} selectedPath={selected} staged={edits} onApply={stage} onClose={() => setAssistantOpen(false)} />}
              {files.length === 0 ? <p className="mt-3 rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500 dark:border-slate-700">No parameter files (.bicepparam) were found{templateFilter ? ' for this template' : ''}.</p> : (
                <div className="mt-3 grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
                  <ul aria-label="Parameter files" className="max-h-[32rem] space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
                    {files.map(item => {
                      const count = Object.keys(edits[item.path] ?? {}).length
                      return (
                        <li key={item.path}>
                          <button type="button" onClick={() => setSelected(item.path)} aria-current={selected === item.path ? 'true' : undefined}
                            className={`w-full rounded-lg px-3 py-2 text-left text-sm ${selected === item.path ? 'bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
                            <span className="block break-all font-mono text-xs">{item.path}</span>
                            <span className="mt-0.5 block text-[11px] text-slate-500">{item.params.length} {item.params.length === 1 ? 'value' : 'values'}{count ? ` · ${count} changed` : ''}</span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>

                  {file && (
                    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                      <h3 className="break-all font-mono text-sm font-semibold">{file.path}</h3>
                      <p className="text-xs text-slate-500">{file.template ? <>Template <span className="font-mono">{file.template}</span></> : file.using ? <>Uses <span className="font-mono">{file.using}</span>, which is not a file in this repository</> : 'This file does not name a template.'}</p>
                      {file.error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">{file.error}</p>}
                      {!file.error && file.params.length === 0 && <p className="mt-3 text-sm text-slate-500">This file sets no parameters.</p>}
                      <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                        {rowsByFile(file.path).map(row => {
                          const edited = row.name in (edits[file.path] ?? {})
                          const value = edited ? edits[file.path][row.name] : row.value
                          return (
                            <li key={row.name} className={`py-3 ${edited ? 'bg-amber-50/60 dark:bg-amber-950/20' : ''}`}>
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="font-mono text-sm font-medium">{row.name}{row.declared?.type ? <span className="ml-2 font-sans text-xs font-normal text-slate-500">{row.declared.type}</span> : null}</p>
                                  {row.declared?.description && <p className="text-xs text-slate-500">{row.declared.description}</p>}
                                </div>
                                {edited && <Button type="button" size="sm" variant="ghost" onClick={() => revert(file.path, row.name)}><Undo2 className="mr-1 h-3.5 w-3.5" /> Revert</Button>}
                              </div>
                              <div className="mt-2">
                                {row.editable
                                  ? <ValueEditor key={`${file.path}:${row.name}:${resetKey}`} row={row} value={value} onChange={next => setValue(file.path, row, next)} onInvalid={flag(file.path, row.name)} />
                                  : <p className="flex items-center gap-2 rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300"><Lock aria-hidden="true" className="h-3.5 w-3.5" /> Locked: this value {row.reason ?? 'cannot be edited here'}.</p>}
                              </div>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </section>

            {dirty && (
              <section aria-labelledby="lz-review" className="sticky bottom-4 mt-6 rounded-xl border border-blue-300 bg-white p-4 shadow-lg dark:border-blue-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 id="lz-review" className="text-sm font-semibold">{changeCount} {changeCount === 1 ? 'change' : 'changes'} in {changedFiles.length} {changedFiles.length === 1 ? 'file' : 'files'}</h2>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setReviewing(value => !value)}>{reviewing ? 'Hide changes' : 'Review changes'}</Button>
                    <Button type="button" size="sm" disabled={saving || invalid.size > 0} onClick={save}><GitPullRequest className="mr-2 h-4 w-4" />{saving ? 'Opening...' : 'Open pull request'}</Button>
                  </div>
                </div>
                {invalid.size > 0 && <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-400">Fix the highlighted values before opening a pull request.</p>}
                {reviewing && (
                  <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto text-xs">
                    {changedFiles.map(([path, values]) => (
                      <li key={path}>
                        <p className="break-all font-mono font-semibold">{path}</p>
                        <ul className="mt-1 space-y-1">
                          {Object.entries(values).map(([name, next]) => {
                            const before = rowsByFile(path).find(row => row.name === name)?.value ?? null
                            return <li key={name} className="break-all"><span className="font-mono">{name}</span>: <span className="text-red-700 line-through dark:text-red-400">{show(before)}</span> → <span className="text-emerald-700 dark:text-emerald-400">{show(next)}</span></li>
                          })}
                        </ul>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}

        {data && <PullRequests projectId={project.id} endpoint={`${endpoint}/pulls`} refreshKey={refreshKey} canDecide={isAdmin} onMerged={() => load()} />}
      </main>
    </AppShell>
  )
}
