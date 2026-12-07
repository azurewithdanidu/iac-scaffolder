'use client'

import { memo, useMemo } from 'react'
import { Background, Controls, ReactFlow, type Node, type NodeProps } from '@xyflow/react'
import { moduleIcon } from '@/app/projects/[projectId]/canvas/icons'
import type { TemplateComponent } from '@/lib/landing-zone/template'
import '@xyflow/react/dist/style.css'

export interface CanvasTemplate { path: string; components: TemplateComponent[] }

type CardData = { title: string; subtitle: string; module: string; template: string; active: boolean }
type LabelData = { path: string; count: number; active: boolean }
type CardNode = Node<CardData, 'card'>
type LabelNode = Node<LabelData, 'label'>

const Card = memo(function Card({ data }: NodeProps<CardNode>) {
  const Icon = moduleIcon(data.module)
  return (
    <div className={`w-[230px] rounded-2xl border bg-white px-3.5 py-3 text-left shadow-md dark:bg-slate-900 ${data.active ? 'border-blue-600 ring-2 ring-blue-500/30' : 'border-slate-200 dark:border-slate-700'}`}>
      <div className="flex items-center gap-3">
        <span className="rounded-xl bg-blue-50 p-2 text-blue-700"><Icon aria-hidden="true" className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-900 dark:text-slate-50">{data.title}</span>
          <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{data.subtitle}</span>
        </span>
      </div>
    </div>
  )
})

const Label = memo(function Label({ data }: NodeProps<LabelNode>) {
  return <div className={`rounded-md px-2 py-1 font-mono text-xs ${data.active ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>{data.path} · {data.count} {data.count === 1 ? 'component' : 'components'}</div>
})

const nodeTypes = { card: Card, label: Label }
const columns = 4

// Every component of every template, one band per template. It is a picture of the landing zone: nothing can be moved, connected or deleted.
export function LandingZoneCanvas({ templates, selected, onSelect }: { templates: CanvasTemplate[]; selected: string | null; onSelect: (templatePath: string | null) => void }) {
  const nodes = useMemo(() => {
    const result: Array<CardNode | LabelNode> = []
    let top = 0
    for (const template of templates) {
      if (!template.components.length) continue
      const active = selected === template.path
      result.push({ id: `label:${template.path}`, type: 'label', position: { x: 0, y: top }, data: { path: template.path, count: template.components.length, active }, draggable: false, selectable: false })
      template.components.forEach((component, index) => result.push({
        id: `${template.path}:${component.symbol}`, type: 'card', draggable: false, selectable: false,
        position: { x: (index % columns) * 260, y: top + 44 + Math.floor(index / columns) * 90 },
        data: { title: component.title, subtitle: component.version ? `${component.symbol} · ${component.version}` : component.symbol, module: component.kind === 'avm' ? component.reference.replace(/^br\/public:/, '').replace(/:.*$/, '') : '', template: template.path, active },
      }))
      top += 44 + Math.ceil(template.components.length / columns) * 90 + 40
    }
    return result
  }, [templates, selected])

  if (!nodes.length) return <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500 dark:border-slate-700">No modules were found in the landing zone templates.</p>
  return (
    <div className="h-[420px] overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950" role="img" aria-label="Read-only diagram of the landing zone components">
      <ReactFlow
        nodes={nodes} edges={[]} nodeTypes={nodeTypes} fitView minZoom={0.2}
        nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} edgesFocusable={false}
        onNodeClick={(_, node) => onSelect(node.type === 'card' ? (node.data as CardData).template : (node.data as LabelData).path)}
        onPaneClick={() => onSelect(null)}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  )
}
