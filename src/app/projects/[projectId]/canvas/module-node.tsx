'use client'

import { memo, useEffect, useState } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { ChevronDown, ChevronRight, ExternalLink, Loader2 } from 'lucide-react'
import { resolveLocalModule, type ModuleInfo } from '@/lib/canvas/structure'
import { moduleIcon } from './icons'

// Reads the modules of another Bicep file in the repository (a local module), by its repository path.
export type LoadModules = (path: string) => Promise<ModuleInfo[]>

export interface ModuleNodeData extends Record<string, unknown> {
  module: ModuleInfo
  // The file that contains this module, which its local module references are relative to.
  templatePath: string
  expanded: boolean
  onToggle: () => void
  loadModules?: LoadModules
  // Where the module is written: shown on the card, e.g. "custom Bicep".
  origin?: string
  active?: boolean
  // Which way the diagram flows, so arrows leave and arrive on the right sides of the card.
  direction?: 'right' | 'down'
}
export type ModuleFlowNode = Node<ModuleNodeData, 'module'>

export const moduleCardWidth = 270
export const moduleCardHeight = 92
// The details scroll inside the card, so an expanded card never grows past this.
export const moduleExpandedHeight = moduleCardHeight + 332

const avmPath = (module: ModuleInfo) => /^br\/public:(avm\/[a-z0-9/-]+):/.exec(module.reference)?.[1]

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2 py-0.5"><dt className="text-slate-500 dark:text-slate-400">{label}</dt><dd className="min-w-0 break-words font-mono">{children}</dd></div>
)

// What is known about a module from the Bicep that names it. A local module is a Bicep file of its own, so what it contains is loaded when it is opened,
// and each module in it opens the same way.
export function ModuleDetails({ module, templatePath, loadModules, depth = 0 }: { module: ModuleInfo; templatePath: string; loadModules?: LoadModules; depth?: number }) {
  const path = module.kind === 'local' ? resolveLocalModule(templatePath, module.reference) : null
  const [children, setChildren] = useState<ModuleInfo[] | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!path || !loadModules || depth >= 5) return
    let active = true
    setChildren(null)
    setError('')
    loadModules(path).then(list => { if (active) setChildren(list) }).catch(failure => { if (active) setError(failure instanceof Error ? failure.message : 'Could not read this module.') })
    return () => { active = false }
  }, [path, loadModules, depth])

  const docs = avmPath(module)
  return (
    <div className="space-y-3 text-[11px] leading-snug">
      <dl>
        <Row label="Source">{module.reference}</Row>
        {module.version && <Row label="Version">{module.version}</Row>}
        {module.deploymentName && <Row label="Deployment">{module.deploymentName}</Row>}
        {module.scope && <Row label="Scope">{module.scope}</Row>}
        {module.condition && <Row label="Only if">{module.condition}</Row>}
        {module.loop && <Row label="Repeats for">{module.loop}</Row>}
        {module.dependsOn.length > 0 && <Row label="Depends on">{module.dependsOn.join(', ')}</Row>}
        {module.uses.length > 0 && <Row label="Reads from">{module.uses.join(', ')}</Row>}
        <Row label="Line">{module.line}</Row>
      </dl>
      {docs && <a href={`https://github.com/Azure/bicep-registry-modules/tree/main/${docs}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline dark:text-blue-400">Module documentation <ExternalLink aria-hidden="true" className="h-3 w-3" /></a>}
      <div>
        <p className="font-semibold">Parameters ({module.params.length})</p>
        {module.params.length === 0 ? <p className="text-slate-500">None are set here; the module&apos;s defaults apply.</p> : (
          <ul className="mt-1 divide-y divide-slate-200 dark:divide-slate-700">
            {module.params.map(param => <li key={param.name} className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] gap-2 py-1"><span className="break-words font-mono font-medium">{param.name}</span><span className="break-words font-mono text-slate-600 dark:text-slate-300">{param.value || '(empty)'}</span></li>)}
          </ul>
        )}
      </div>
      {module.kind === 'local' && (
        <div>
          <p className="font-semibold">Contains</p>
          {!path ? <p className="text-slate-500">This module path cannot be opened.</p>
            : depth >= 5 ? <p className="text-slate-500">Nested too deeply to show.</p>
            : error ? <p role="alert" className="text-red-700 dark:text-red-400">{error}</p>
            : !children ? <p role="status" className="flex items-center gap-1 text-slate-500"><Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" /> Loading {path}...</p>
            : children.length === 0 ? <p className="text-slate-500">No modules in <span className="font-mono">{path}</span>; it deploys resources directly.</p>
            : (
              <ul className="mt-1 space-y-1.5">
                {children.map(child => {
                  const key = child.symbol
                  const isOpen = open.has(key)
                  return (
                    <li key={key} className="rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-950">
                      <button type="button" aria-expanded={isOpen} onClick={() => setOpen(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })} className="flex w-full items-center gap-1 text-left font-medium">
                        {isOpen ? <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
                        <span className="min-w-0 flex-1 truncate">{child.symbol}</span><span className="shrink-0 text-slate-500">{child.title}{child.version ? ` ${child.version}` : ''}</span>
                      </button>
                      {isOpen && <div className="mt-2"><ModuleDetails module={child} templatePath={path} loadModules={loadModules} depth={depth + 1} /></div>}
                    </li>
                  )
                })}
              </ul>
            )}
        </div>
      )}
    </div>
  )
}

// A module of a hand-written template, as a card on the canvas. It can be opened for details; it is a picture of the Bicep, not something to edit.
export const ModuleNode = memo(function ModuleNode({ data }: NodeProps<ModuleFlowNode>) {
  const { module } = data
  const Icon = moduleIcon(module.kind === 'avm' ? module.reference.replace(/^br\/public:/, '').replace(/:.*$/, '') : '')
  const vertical = data.direction === 'down'
  const badges = [module.condition ? 'conditional' : '', module.loop ? 'repeated' : '', module.kind === 'local' ? 'local module' : ''].filter(Boolean)
  return (
    <div className={`rounded-2xl border bg-white text-left shadow-md dark:bg-slate-900 ${data.active ? 'border-blue-600 ring-2 ring-blue-500/30' : 'border-slate-200 dark:border-slate-700'}`} style={{ width: moduleCardWidth }}>
      <Handle type="target" position={vertical ? Position.Top : Position.Left} isConnectable={false} className="!h-2.5 !w-2.5 !border-2 !border-white !bg-slate-400" />
      <div className="flex items-start gap-3 px-3.5 py-3">
        <span className="rounded-xl bg-blue-50 p-2 text-blue-700"><Icon aria-hidden="true" className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-900 dark:text-slate-50">{module.symbol}</span>
          <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{module.title}{module.version ? ` · ${module.version}` : ''}</span>
          <span className="mt-1 flex flex-wrap gap-1">
            {badges.map(badge => <span key={badge} className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">{badge}</span>)}
            {data.origin && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">{data.origin}</span>}
          </span>
        </span>
        <button type="button" aria-expanded={data.expanded} aria-label={`${data.expanded ? 'Hide' : 'Show'} details of ${module.symbol}`} onClick={data.onToggle}
          className="nodrag rounded-md p-1 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
          {data.expanded ? <ChevronDown aria-hidden="true" className="h-4 w-4" /> : <ChevronRight aria-hidden="true" className="h-4 w-4" />}
        </button>
      </div>
      {data.expanded && (
        <div className="nodrag nowheel max-h-[320px] overflow-auto border-t border-slate-200 px-3.5 py-3 dark:border-slate-700">
          <ModuleDetails module={module} templatePath={data.templatePath} loadModules={data.loadModules} />
        </div>
      )}
      <Handle type="source" position={vertical ? Position.Bottom : Position.Right} isConnectable={false} className="!h-2.5 !w-2.5 !border-2 !border-white !bg-slate-400" />
    </div>
  )
})
