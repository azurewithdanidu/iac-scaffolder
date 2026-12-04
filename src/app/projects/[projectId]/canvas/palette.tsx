'use client'

import { useEffect, useMemo, useState } from 'react'
import { Search, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import type { CatalogEntry } from '@/lib/avm/schema'
import { moduleIcon } from './icons'
import type { AvmState } from './use-avm'

export function ResourcePalette({ avm, onAdd, onClose, adding }: { avm: AvmState; onAdd: (entry: CatalogEntry) => void; onClose: () => void; adding: string | null }) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<CatalogEntry['kind']>('resource')
  const [showAll, setShowAll] = useState(false)
  const { catalog, catalogError, loadCatalog } = avm

  useEffect(() => { if (!catalog) loadCatalog() }, [catalog, loadCatalog])

  const results = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean).map(term => term.length > 3 ? term.replace(/s$/, '') : term)
    return (catalog ?? []).filter(entry => entry.kind === kind && (showAll || entry.status === 'Available') &&
      terms.every(term => `${entry.title} ${entry.aliases ?? ''} ${entry.module} ${entry.resourceType ?? ''} ${entry.description}`.toLowerCase().includes(term)))
  }, [catalog, kind, query, showAll])

  const counts = useMemo(() => ({
    resource: (catalog ?? []).filter(entry => entry.kind === 'resource' && (showAll || entry.status === 'Available')).length,
    pattern: (catalog ?? []).filter(entry => entry.kind === 'pattern' && (showAll || entry.status === 'Available')).length,
  }), [catalog, showAll])

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between">
        <h4 className="font-semibold">Add from Azure Verified Modules</h4>
        <button type="button" onClick={onClose} aria-label="Close module catalog" className="rounded p-1 hover:bg-slate-200 dark:hover:bg-slate-800"><X className="h-4 w-4" /></button>
      </div>
      <div className="relative mt-3">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <Input autoFocus aria-label="Search modules" placeholder="Search, e.g. storage, vnet, app service" value={query} onChange={event => setQuery(event.target.value)} className="pl-9" />
      </div>
      <div role="tablist" aria-label="Module type" className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-slate-200 p-1 text-sm dark:bg-slate-800">
        {(['resource', 'pattern'] as const).map(item => (
          <button key={item} role="tab" type="button" aria-selected={kind === item} onClick={() => setKind(item)}
            className={`rounded-md px-2 py-1.5 font-medium ${kind === item ? 'bg-white shadow-sm dark:bg-slate-950' : 'text-slate-600 dark:text-slate-300'}`}>
            {item === 'resource' ? 'Resources' : 'Patterns'} {catalog && <span className="text-xs text-slate-500">({counts[item]})</span>}
          </button>
        ))}
      </div>
      <label className="mt-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
        <input type="checkbox" checked={showAll} onChange={event => setShowAll(event.target.checked)} className="rounded" />
        Include proposed and orphaned modules
      </label>
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1" aria-live="polite">
        {!catalog && !catalogError && <p className="text-sm text-slate-500">Loading the module catalog...</p>}
        {catalogError && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{catalogError} <button type="button" className="font-medium underline" onClick={loadCatalog}>Try again</button></div>}
        {catalog && results.length === 0 && <p className="text-sm text-slate-500">No modules match your search.</p>}
        <ul className="space-y-2">
          {results.slice(0, 150).map(entry => {
            const Icon = moduleIcon(entry.module)
            return (
              <li key={entry.module}>
                <button type="button" disabled={!!adding} onClick={() => onAdd(entry)}
                  className="flex w-full items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-blue-400 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900">
                  <span className="rounded-lg bg-blue-50 p-2 text-blue-700"><Icon aria-hidden="true" className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2"><span className="truncate text-sm font-semibold">{entry.title}</span>
                      {entry.status !== 'Available' && <span className="rounded bg-amber-100 px-1.5 text-[10px] font-semibold uppercase text-amber-800">{entry.status}</span>}</span>
                    {entry.aliases && <span className="block truncate text-[11px] text-slate-600 dark:text-slate-400">{entry.aliases}</span>}
                    <span className="block truncate font-mono text-[11px] text-slate-500">{entry.module}</span>
                    {adding === entry.module && <span className="mt-1 block text-xs text-blue-700">Adding...</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        {results.length > 150 && <p className="mt-2 text-xs text-slate-500">Showing 150 of {results.length}. Refine your search to see more.</p>}
      </div>
    </div>
  )
}
