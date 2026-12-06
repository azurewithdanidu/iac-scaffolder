'use client'

import { useRef, useState } from 'react'
import { FilePlus2, FileText, Pencil, Star, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { parameterFilePath, type CanvasModel } from '@/lib/canvas/model'

interface Props {
  model: CanvasModel
  groupPath: string
  activeId: string
  disabled?: boolean
  problems: Set<string>
  onSelect: (id: string) => void
  onAdd: (input: { name: string; environment: string; fromId: string }) => void
  onRename: (id: string, input: { name: string; environment: string }) => void
  onMakePrimary: (id: string) => void
  onDelete: (id: string) => void
}

export function ParameterTabs({ model, groupPath, activeId, disabled, problems, onSelect, onAdd, onRename, onMakePrimary, onDelete }: Props) {
  const sets = model.parameterSets ?? []
  const active = sets.find(set => set.id === activeId) ?? sets[0]
  const [form, setForm] = useState<'new' | 'rename' | null>(null)
  const [name, setName] = useState('')
  const [environment, setEnvironment] = useState('')
  const [fromId, setFromId] = useState(activeId)
  const tabs = useRef<Array<HTMLButtonElement | null>>([])
  if (!active) return null
  const primary = sets[0].id === active.id

  function open(kind: 'new' | 'rename') {
    setForm(kind)
    setName(kind === 'rename' ? active.name : '')
    setEnvironment(kind === 'rename' ? active.environment ?? '' : '')
    setFromId(active.id)
  }

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    if (form === 'new') onAdd({ name, environment, fromId })
    else onRename(active.id, { name, environment })
    setForm(null)
  }

  function keyDown(event: React.KeyboardEvent, index: number) {
    const move = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : event.key === 'Home' ? -index : event.key === 'End' ? sets.length : 0
    if (!move) return
    event.preventDefault()
    const next = Math.min(sets.length - 1, Math.max(0, event.key === 'Home' ? 0 : event.key === 'End' ? sets.length - 1 : index + move))
    onSelect(sets[next].id)
    tabs.current[next]?.focus()
  }

  return (
    <section aria-label="Parameter files" className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-950">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><FileText aria-hidden="true" className="h-3.5 w-3.5" /> Parameter files</span>
        <div role="tablist" aria-label="Parameter files" className="flex min-w-0 flex-1 flex-wrap gap-1">
          {sets.map((set, index) => {
            const selected = set.id === active.id
            return (
              <button key={set.id} ref={element => { tabs.current[index] = element }} type="button" role="tab" id={`pset-tab-${set.id}`} aria-selected={selected} tabIndex={selected ? 0 : -1}
                disabled={disabled} onClick={() => onSelect(set.id)} onKeyDown={event => keyDown(event, index)}
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 ${selected
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:border-blue-400 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200'}`}>
                {index === 0 && <Star aria-label="Primary" className="h-3 w-3 fill-current" />}
                {set.name}
                {set.environment && <span className={`rounded px-1.5 text-[10px] font-semibold uppercase ${selected ? 'bg-blue-500 text-white' : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'}`}>{set.environment}</span>}
                {problems.has(set.id) && <span aria-label="Has problems" className="h-2 w-2 rounded-full bg-red-500" />}
              </button>
            )
          })}
        </div>
        <Button type="button" size="sm" variant="outline" disabled={disabled || sets.length >= 20} onClick={() => open('new')}><FilePlus2 className="mr-1.5 h-4 w-4" /> New parameter file</Button>
      </div>

      <div role="tabpanel" aria-labelledby={`pset-tab-${active.id}`} className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
        <p>
          Editing values for <span className="font-mono">{parameterFilePath(groupPath, active.id)}</span>.
          {primary ? ' This is the primary file: the canvas, checks and assistant use its values.' : ' Values you change here apply to this file only.'}
        </p>
        <div className="flex gap-1">
          <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => open('rename')}><Pencil className="mr-1 h-3.5 w-3.5" /> Rename</Button>
          {!primary && <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onMakePrimary(active.id)}><Star className="mr-1 h-3.5 w-3.5" /> Make primary</Button>}
          {sets.length > 1 && <Button type="button" size="sm" variant="outline" className="text-red-700 dark:text-red-400" disabled={disabled} onClick={() => { if (window.confirm(`Delete the parameter file ${active.name}? It is removed from the repository when you save.`)) onDelete(active.id) }}><Trash2 className="mr-1 h-3.5 w-3.5" /> Delete</Button>}
        </div>
      </div>

      {form && (
        <form onSubmit={submit} className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900 sm:grid-cols-[1fr_1fr_auto]">
          <div>
            <label htmlFor="pset-name" className="mb-1 block text-xs font-medium">File name</label>
            <Input id="pset-name" value={name} onChange={event => setName(event.target.value)} maxLength={60} placeholder="e.g. production" required autoFocus />
          </div>
          <div>
            <label htmlFor="pset-env" className="mb-1 block text-xs font-medium">Environment <span className="font-normal text-slate-500">(optional)</span></label>
            <Input id="pset-env" value={environment} onChange={event => setEnvironment(event.target.value)} maxLength={30} placeholder="e.g. prod" />
          </div>
          <div className="flex items-end gap-2">
            <Button type="submit" size="sm">{form === 'new' ? 'Create' : 'Save'}</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setForm(null)}>Cancel</Button>
          </div>
          {form === 'new' && (
            <fieldset className="sm:col-span-3">
              <legend className="mb-1 text-xs font-medium">Start from the values of</legend>
              <div className="flex flex-wrap gap-2">
                {sets.map(set => (
                  <label key={set.id} className="flex items-center gap-1.5 text-xs">
                    <input type="radio" name="pset-from" checked={fromId === set.id} onChange={() => setFromId(set.id)} /> {set.name}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">The new file gets its own copy of every value. Change it afterwards without affecting the others. Secure values are never stored; each file reads them from environment variables.</p>
            </fieldset>
          )}
        </form>
      )}
    </section>
  )
}
