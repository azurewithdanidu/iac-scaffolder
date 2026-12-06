'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, FileDown, FilePlus2, Pencil, Star, Table2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { parameterFilePath, type CanvasModel, type JsonValue } from '@/lib/canvas/model'
import { matchesLeaf, secureEnvironmentName, sourceIn, valueIn, type DeclaredParameter, type ValueSource } from '@/lib/canvas/parameters'

export interface OutsideChange { setId: string; fileName: string }
export interface ImportableFile { path: string; fileName: string }

interface Props {
  model: CanvasModel
  groupPath: string
  declared: DeclaredParameter[]
  activeId: string
  disabled?: boolean
  problems: Set<string>
  outside: OutsideChange[]
  importable: ImportableFile[]
  // Resources that declare only the parameters they set, because Bicep allows 256 parameters per template.
  compactResources: string[]
  onSelect: (id: string) => void
  onAdd: (input: { name: string; environment: string; fromId: string }) => void
  onRename: (id: string, input: { name: string; environment: string }) => void
  onMakePrimary: (id: string) => void
  onDelete: (id: string) => void
  onEdit: (setId: string, item: DeclaredParameter, value: JsonValue) => void
  onAdopt: (setId: string) => void
  onKeep: (setId: string) => void
  onImport: (path: string) => void
}

const fileName = (setId: string) => `${setId}.bicepparam`
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)

function JsonCell({ label, value, type, disabled, onCommit }: { label: string; value: JsonValue | undefined; type: 'array' | 'object'; disabled?: boolean; onCommit: (value: JsonValue) => void }) {
  const current = value === undefined ? '' : JSON.stringify(value, null, 2)
  const [text, setText] = useState(current)
  const [error, setError] = useState('')
  useEffect(() => { setText(current); setError('') }, [current])
  return (
    <div>
      <textarea aria-label={label} disabled={disabled} spellCheck={false} rows={Math.min(8, Math.max(2, text.split('\n').length))} value={text} placeholder={type === 'array' ? '[]' : '{}'}
        onChange={event => setText(event.target.value)}
        onBlur={() => {
          if (!text.trim() && value === undefined) return
          try {
            const parsed = JSON.parse(text) as JsonValue
            if (!matchesLeaf(parsed, type)) throw new Error()
            setError('')
            if (!same(parsed, value)) onCommit(parsed)
          } catch {
            setError(`Enter a valid JSON ${type === 'array' ? 'list' : 'object'}.`)
          }
        }}
        className="w-full rounded-md border border-slate-300 bg-white p-1.5 font-mono text-xs dark:border-slate-600 dark:bg-slate-950" />
      {error && <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">{error}</p>}
    </div>
  )
}

function IntCell({ label, value, disabled, onCommit }: { label: string; value: number | undefined; disabled?: boolean; onCommit: (value: number) => void }) {
  const [text, setText] = useState(value === undefined ? '' : String(value))
  useEffect(() => { setText(current => (current !== '' && Number(current) === value ? current : value === undefined ? '' : String(value))) }, [value])
  return (
    <Input aria-label={label} type="number" disabled={disabled} value={text} className="h-8 text-xs"
      onChange={event => { setText(event.target.value); const number = Number(event.target.value); if (event.target.value !== '' && Number.isSafeInteger(number)) onCommit(number) }} />
  )
}

const sourceText: Record<ValueSource, string> = { override: 'set in this file', set: '', default: 'template default', optional: 'optional, not set', missing: 'required, not set' }

function ValueCell({ declaration, value, source, label, disabled, onCommit }: { declaration: DeclaredParameter; value: JsonValue | undefined; source: ValueSource; label: string; disabled?: boolean; onCommit: (value: JsonValue) => void }) {
  if (declaration.secure) {
    return <span className="text-xs text-purple-800 dark:text-purple-300">Supplied at deploy time from <span className="font-mono">{secureEnvironmentName(declaration.symbol)}</span></span>
  }
  const placeholder = declaration.defaultExpression ? `Default: ${declaration.defaultExpression}` : declaration.nullable ? 'Not set' : ''
  let control: React.ReactNode
  if (declaration.type === 'bool') {
    control = (
      <select aria-label={label} disabled={disabled} value={value === undefined ? '' : String(value)} onChange={event => event.target.value && onCommit(event.target.value === 'true')}
        className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs dark:border-slate-600 dark:bg-slate-950">
        {value === undefined && <option value="">Not set</option>}
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
    )
  } else if (declaration.type === 'int') control = <IntCell label={label} value={value === undefined ? undefined : Number(value)} disabled={disabled} onCommit={onCommit} />
  else if (declaration.type === 'array' || declaration.type === 'object') control = <JsonCell label={label} value={value} type={declaration.type} disabled={disabled} onCommit={onCommit} />
  else control = <Input aria-label={label} disabled={disabled} value={value === undefined ? '' : String(value)} placeholder={placeholder} className="h-8 text-xs" onChange={event => onCommit(event.target.value)} />
  return (
    <div>
      {control}
      {sourceText[source] && <p className={`mt-0.5 text-[11px] ${source === 'missing' ? 'font-medium text-red-700 dark:text-red-400' : 'text-slate-500'}`}>{sourceText[source]}</p>}
    </div>
  )
}

export function ParametersPanel({ model, groupPath, declared, activeId, disabled, problems, outside, importable, compactResources, onSelect, onAdd, onRename, onMakePrimary, onDelete, onEdit, onAdopt, onKeep, onImport }: Props) {
  const sets = useMemo(() => model.parameterSets ?? [], [model.parameterSets])
  const active = sets.find(set => set.id === activeId) ?? sets[0]
  const [open, setOpen] = useState(true)
  const [compare, setCompare] = useState(false)
  const [filter, setFilter] = useState('')
  const [form, setForm] = useState<'new' | 'rename' | null>(null)
  const [name, setName] = useState('')
  const [environment, setEnvironment] = useState('')
  const [fromId, setFromId] = useState(activeId)
  const tabs = useRef<Array<HTMLButtonElement | null>>([])
  const [onlySet, setOnlySet] = useState(false)
  if (!active) return null
  const primary = sets[0].id === active.id
  const shown = compare ? sets : [active]
  const needle = filter.trim().toLowerCase()
  const rows = declared.filter(item => {
    if (needle && !`${item.symbol} ${item.owner}`.toLowerCase().includes(needle)) return false
    if (!onlySet) return true
    // Hide values that simply use the template default.
    return shown.some(set => { const source = sourceIn(model, item, set.id); return source === 'set' || source === 'override' || source === 'missing' })
  })
  const owners = Array.from(new Set(rows.map(item => item.owner)))
  const activeOutside = outside.find(item => item.setId === active.id)

  function openForm(kind: 'new' | 'rename') {
    setForm(kind)
    setName(kind === 'rename' ? active.id : '')
    setEnvironment(kind === 'rename' ? active.environment ?? '' : '')
    setFromId(active.id)
  }

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    if (form === 'new') onAdd({ name: name.replace(/\.bicepparam$/i, ''), environment, fromId })
    else onRename(active.id, { name: name.replace(/\.bicepparam$/i, ''), environment })
    setForm(null)
  }

  function keyDown(event: React.KeyboardEvent, index: number) {
    const target = event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? sets.length - 1 : -1
    if (target < 0) return
    event.preventDefault()
    const next = Math.min(sets.length - 1, Math.max(0, target))
    onSelect(sets[next].id)
    tabs.current[next]?.focus()
  }

  return (
    <section aria-labelledby="parameters-heading" className="mt-4 rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open} aria-controls="parameters-body" className="flex items-center gap-2 text-left">
          {open ? <ChevronDown aria-hidden="true" className="h-4 w-4" /> : <ChevronRight aria-hidden="true" className="h-4 w-4" />}
          <h4 id="parameters-heading" className="text-base font-semibold">Parameters</h4>
          <span className="text-xs text-slate-500">{declared.filter(item => !item.secure).length} values · {sets.length} parameter file{sets.length === 1 ? '' : 's'}</span>
          {outside.length > 0 && <span className="flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900"><AlertTriangle aria-hidden="true" className="h-3 w-3" /> {outside.length} changed in the repository</span>}
        </button>
      </div>

      {open && (
        <div id="parameters-body" className="border-t border-slate-200 px-4 pb-4 dark:border-slate-700">
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label="Parameter files" className="flex min-w-0 flex-1 flex-wrap gap-1">
              {sets.map((set, index) => {
                const selected = set.id === active.id
                return (
                  <button key={set.id} ref={element => { tabs.current[index] = element }} type="button" role="tab" id={`pset-tab-${set.id}`} aria-selected={selected} aria-controls="pset-panel" tabIndex={selected ? 0 : -1}
                    disabled={disabled} onClick={() => onSelect(set.id)} onKeyDown={event => keyDown(event, index)}
                    className={`flex items-center gap-1.5 rounded-t-lg border px-3 py-1.5 font-mono text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 ${selected
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-300 bg-slate-50 text-slate-700 hover:border-blue-400 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-200'}`}>
                    {index === 0 && <Star aria-label="Primary file" className="h-3 w-3 fill-current" />}
                    {fileName(set.id)}
                    {set.environment && <span className={`rounded px-1.5 font-sans text-[10px] font-semibold uppercase ${selected ? 'bg-blue-500 text-white' : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'}`}>{set.environment}</span>}
                    {outside.some(item => item.setId === set.id) && <AlertTriangle aria-label="Changed in the repository" className="h-3 w-3 text-amber-400" />}
                    {problems.has(set.id) && <span aria-label="Has problems" className="h-2 w-2 rounded-full bg-red-500" />}
                  </button>
                )
              })}
              <button type="button" onClick={() => openForm('new')} disabled={disabled || sets.length >= 20}
                className="flex items-center gap-1.5 rounded-t-lg border border-dashed border-slate-400 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-500 hover:text-blue-700 disabled:opacity-50 dark:text-slate-200">
                <FilePlus2 aria-hidden="true" className="h-3.5 w-3.5" /> New parameter file
              </button>
            </div>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={compare} onChange={event => setCompare(event.target.checked)} className="rounded" /> <Table2 aria-hidden="true" className="h-3.5 w-3.5" /> Compare all files</label>
          </div>

          {form && (
            <form onSubmit={submit} className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-950 sm:grid-cols-[1fr_1fr_auto]">
              <div>
                <label htmlFor="pset-name" className="mb-1 block text-xs font-medium">File name</label>
                <div className="flex items-center gap-1">
                  <Input id="pset-name" value={name} onChange={event => setName(event.target.value)} maxLength={40} placeholder="e.g. prod" required autoFocus className="font-mono" />
                  <span className="font-mono text-xs text-slate-500">.bicepparam</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">Saved as <span className="font-mono">{parameterFilePath(groupPath, 'name')}</span>. Lowercase letters, numbers and hyphens.</p>
              </div>
              <div>
                <label htmlFor="pset-env" className="mb-1 block text-xs font-medium">Environment label <span className="font-normal text-slate-500">(optional)</span></label>
                <Input id="pset-env" value={environment} onChange={event => setEnvironment(event.target.value)} maxLength={30} placeholder="e.g. prod" />
              </div>
              <div className="flex items-end gap-2">
                <Button type="submit" size="sm">{form === 'new' ? 'Create' : 'Save'}</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setForm(null)}>Cancel</Button>
              </div>
              {form === 'new' && (
                <fieldset className="sm:col-span-3">
                  <legend className="mb-1 text-xs font-medium">Start from the values of</legend>
                  <div className="flex flex-wrap gap-3">
                    {sets.map(set => <label key={set.id} className="flex items-center gap-1.5 font-mono text-xs"><input type="radio" name="pset-from" checked={fromId === set.id} onChange={() => setFromId(set.id)} /> {fileName(set.id)}</label>)}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">The new file gets its own copy of every value. Secure values are never stored; each file reads them from environment variables.</p>
                </fieldset>
              )}
              {form === 'rename' && <p className="text-[11px] text-slate-500 sm:col-span-3">Renaming deletes the old file and writes the new one when you save.</p>}
            </form>
          )}

          {importable.length > 0 && (
            <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100">
              <p className="font-semibold">Parameter files found in the repository</p>
              <p className="mt-1 text-xs">These files are not part of this design. Import one to edit its values here.</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {importable.map(file => (
                  <li key={file.path}><Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onImport(file.path)}><FileDown className="mr-1.5 h-3.5 w-3.5" /> Import <span className="ml-1 font-mono">{file.fileName}</span></Button></li>
                ))}
              </ul>
            </div>
          )}

          <div id="pset-panel" role="tabpanel" aria-labelledby={`pset-tab-${active.id}`}>
            {activeOutside && (
              <div role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
                <p className="flex items-center gap-2 font-semibold"><AlertTriangle aria-hidden="true" className="h-4 w-4" /> <span className="font-mono">{activeOutside.fileName}</span> was changed in the repository</p>
                <p className="mt-1 text-xs">Bring its values into the canvas, or keep the canvas version. Saving without choosing is not possible, so nothing is overwritten by accident.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={() => onAdopt(active.id)} disabled={disabled}>Use the repository values</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => onKeep(active.id)} disabled={disabled}>Keep the canvas values</Button>
                </div>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
              <p>
                {compare ? 'Values for every file. Edit any cell.' : <>Values in <span className="font-mono">{parameterFilePath(groupPath, active.id)}</span>.</>}
                {primary ? ' This is the primary file: the canvas, checks and assistant use its values.' : compare ? '' : ' Changes here apply to this file only.'}
              </p>
              <div className="flex flex-wrap gap-1">
                <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => openForm('rename')}><Pencil className="mr-1 h-3.5 w-3.5" /> Rename</Button>
                {!primary && <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onMakePrimary(active.id)}><Star className="mr-1 h-3.5 w-3.5" /> Make primary</Button>}
                {sets.length > 1 && <Button type="button" size="sm" variant="outline" className="text-red-700 dark:text-red-400" disabled={disabled} onClick={() => { if (window.confirm(`Delete ${fileName(active.id)}? It is removed from the repository when you save.`)) onDelete(active.id) }}><Trash2 className="mr-1 h-3.5 w-3.5" /> Delete</Button>}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-4">
              <Input aria-label="Filter parameters" placeholder="Filter parameters" value={filter} onChange={event => setFilter(event.target.value)} className="max-w-sm" />
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={onlySet} onChange={event => setOnlySet(event.target.checked)} className="rounded" /> Only values that are set or required</label>
            </div>
            {compactResources.length > 0 && (
              <p role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                Bicep allows at most 256 parameters in one template, so <span className="font-mono">{compactResources.join(', ')}</span> only declare{compactResources.length === 1 ? 's' : ''} the parameters {compactResources.length === 1 ? 'it sets' : 'they set'}. Set a value on its card to make another parameter available here, or split the design into more groups.
              </p>
            )}

            {declared.length === 0 ? (
              <p className="mt-3 rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500 dark:border-slate-700">Add a resource and set a value to see its parameters here.</p>
            ) : rows.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No parameters match.</p>
            ) : (
              <div className="mt-3 max-h-[28rem] overflow-auto rounded-lg border border-slate-200 dark:border-slate-700">
                <table className="w-full border-collapse text-left text-sm">
                  <caption className="sr-only">Parameter values{compare ? ' for every parameter file' : ` in ${fileName(active.id)}`}</caption>
                  <thead className="sticky top-0 z-10 bg-slate-100 text-xs dark:bg-slate-800">
                    <tr>
                      <th scope="col" className="w-64 px-3 py-2 font-semibold">Parameter</th>
                      {shown.map(set => <th key={set.id} scope="col" className="min-w-[14rem] px-3 py-2 font-mono font-semibold">{fileName(set.id)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {owners.map(owner => (
                      <OwnerRows key={owner} owner={owner} items={rows.filter(item => item.owner === owner)} shown={shown} model={model} compare={compare} disabled={disabled} onEdit={onEdit} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2 text-[11px] text-slate-500">Values set as a Bicep expression stay in the template and are not listed. Secure values are never stored.</p>
          </div>
        </div>
      )}
    </section>
  )
}

function OwnerRows({ owner, items, shown, model, compare, disabled, onEdit }: {
  owner: string
  items: DeclaredParameter[]
  shown: Array<{ id: string }>
  model: CanvasModel
  compare: boolean
  disabled?: boolean
  onEdit: (setId: string, item: DeclaredParameter, value: JsonValue) => void
}) {
  return (
    <>
      <tr className="bg-slate-50 dark:bg-slate-950"><th scope="rowgroup" colSpan={shown.length + 1} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">{owner}</th></tr>
      {items.map(item => {
        const cells = shown.map(set => valueIn(model, item, set.id))
        const differs = compare && cells.some(cell => !same(cell, cells[0]))
        return (
          <tr key={item.key} className={`border-t border-slate-200 align-top dark:border-slate-700 ${differs ? 'bg-amber-50/60 dark:bg-amber-950/30' : ''}`}>
            <th scope="row" className="px-3 py-2 text-left font-normal">
              <span className="block break-all font-mono text-xs font-semibold">{item.symbol}</span>
              <span className="text-[11px] text-slate-500">{item.type}{item.nullable ? '?' : ''}{differs ? ' · differs between files' : ''}</span>
            </th>
            {shown.map((set, index) => (
              <td key={set.id} className="px-3 py-2">
                <ValueCell declaration={item} value={cells[index]} source={sourceIn(model, item, set.id)} label={`${item.symbol} in ${set.id}.bicepparam`} disabled={disabled} onCommit={value => onEdit(set.id, item, value)} />
              </td>
            ))}
          </tr>
        )
      })}
    </>
  )
}
