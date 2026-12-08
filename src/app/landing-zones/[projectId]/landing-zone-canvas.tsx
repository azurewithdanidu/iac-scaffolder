'use client'

import { memo, useCallback, useMemo, useState } from 'react'
import { Background, Controls, MarkerType, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react'
import { ModuleNode, moduleCardHeight, moduleCardWidth, moduleExpandedHeight, type LoadModules, type ModuleFlowNode } from '@/app/projects/[projectId]/canvas/module-node'
import { layoutModules, moduleEdges, type ModuleInfo } from '@/lib/canvas/structure'
import '@xyflow/react/dist/style.css'

export interface CanvasTemplate { path: string; components: ModuleInfo[] }

type LabelData = { path: string; count: number; active: boolean }
type LabelNode = Node<LabelData, 'label'>
type FlowNode = ModuleFlowNode | LabelNode

const Label = memo(function Label({ data }: NodeProps<LabelNode>) {
  return <div className={`rounded-md px-2 py-1 font-mono text-xs ${data.active ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>{data.path} · {data.count} {data.count === 1 ? 'module' : 'modules'}</div>
})

const nodeTypes = { module: ModuleNode, label: Label }
const idOf = (template: string, symbol: string) => `${template}::${symbol}`

// Every module of every template, one band per template, with arrows between modules that depend on or read from each other. Each module opens in
// place to show what it is given and, for a local module, the modules inside its own file. It is a picture of the Bicep: nothing here can be edited.
export function LandingZoneCanvas({ templates, selected, onSelect, loadModules }: {
  templates: CanvasTemplate[]
  selected: string | null
  onSelect: (templatePath: string | null) => void
  loadModules: LoadModules
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const toggle = useCallback((id: string) => setExpanded(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next }), [])

  const { nodes, edges } = useMemo(() => {
    const nodes: FlowNode[] = []
    const edges: Edge[] = []
    let top = 0
    for (const template of templates) {
      if (!template.components.length) continue
      const active = selected === template.path
      nodes.push({ id: `label:${template.path}`, type: 'label', position: { x: 0, y: top }, data: { path: template.path, count: template.components.length, active }, draggable: false, selectable: false })
      const open = new Set(template.components.filter(item => expanded.has(idOf(template.path, item.symbol))).map(item => item.symbol))
      const { placed, height } = layoutModules(template.components, { origin: { x: 0, y: top + 44 }, expanded: open, collapsedHeight: moduleCardHeight, expandedHeight: moduleExpandedHeight, columnWidth: moduleCardWidth + 60, gap: 24 })
      for (const item of template.components) {
        const at = placed.find(entry => entry.symbol === item.symbol) as { x: number; y: number }
        nodes.push({
          id: idOf(template.path, item.symbol), type: 'module', position: { x: at.x, y: at.y }, draggable: false, selectable: false, connectable: false,
          data: { module: item, templatePath: template.path, expanded: open.has(item.symbol), onToggle: () => toggle(idOf(template.path, item.symbol)), loadModules, active },
        })
      }
      for (const edge of moduleEdges(template.components)) {
        edges.push({
          id: `${template.path}::${edge.from}->${edge.to}:${edge.kind}`, source: idOf(template.path, edge.from), target: idOf(template.path, edge.to), selectable: false, focusable: false,
          label: edge.kind === 'dependsOn' ? 'depends on' : 'uses outputs', style: { stroke: '#64748b', strokeWidth: 1.5, ...(edge.kind === 'dependsOn' ? { strokeDasharray: '5 4' } : {}) },
          markerEnd: { type: MarkerType.ArrowClosed, color: '#64748b' }, labelStyle: { fontSize: 10, fill: '#475569' }, labelBgStyle: { fill: '#ffffff', fillOpacity: 0.9 }, labelBgPadding: [4, 2] as [number, number],
        })
      }
      top += 44 + height + 60
    }
    return { nodes, edges }
  }, [templates, selected, expanded, toggle, loadModules])

  if (!nodes.length) return <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500 dark:border-slate-700">No modules were found in the landing zone templates.</p>
  return (
    <div className="h-[560px] overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950" aria-label="Read-only diagram of the landing zone modules">
      <ReactFlow
        nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ maxZoom: 1, padding: 0.15 }} minZoom={0.2}
        nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} edgesFocusable={false}
        onNodeClick={(_, node) => { if (node.type === 'label') onSelect((node.data as LabelData).path); else onSelect((node.data as { templatePath: string }).templatePath) }}
        onPaneClick={() => onSelect(null)}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={24} size={1} color="#cbd5e1" />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  )
}
