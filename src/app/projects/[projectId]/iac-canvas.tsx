'use client'

import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import {
  Background, ConnectionMode, Controls, Handle, MarkerType, Position, ReactFlow, applyNodeChanges,
  type Connection, type Edge, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react'
import { ruleInfo } from '@/lib/canvas/links'
import type { CanvasModel } from '@/lib/canvas/model'
import type { ChangeKind } from '@/lib/canvas/preview'
import { CustomCodeIcon, moduleIcon } from './canvas/icons'
import { ModuleNode, moduleCardHeight, moduleCardWidth, moduleExpandedHeight, type LoadModules, type ModuleFlowNode } from './canvas/module-node'
import { layoutModules, moduleEdges, parseModules } from '@/lib/canvas/structure'
import '@xyflow/react/dist/style.css'

export const customNodeId = '__custom__'

type CardData = { title: string; subtitle: string; module: string; errors: number; warnings: number; custom: boolean; change?: ChangeKind }
const changeStyle: Record<ChangeKind, string> = {
  added: 'border-emerald-500 ring-2 ring-emerald-400/40',
  changed: 'border-amber-500 ring-2 ring-amber-400/40',
  removed: 'border-red-500 border-dashed opacity-60',
}
const changeLabel: Record<ChangeKind, string> = { added: 'New', changed: 'Changed', removed: 'Removed' }
type CardNode = Node<CardData, 'card'>

const ResourceCard = memo(function ResourceCard({ data, selected }: NodeProps<CardNode>) {
  const Icon = data.custom ? CustomCodeIcon : moduleIcon(data.module)
  return (
    <div className={`w-[230px] rounded-2xl border bg-white px-3.5 py-3 text-left shadow-md transition dark:bg-slate-900 ${data.change ? changeStyle[data.change] : selected ? 'border-blue-600 ring-2 ring-blue-500/40' : data.errors ? 'border-red-400' : 'border-slate-300 dark:border-slate-600'} ${data.custom ? 'border-dashed' : ''}`}>
      {!data.custom && <Handle type="target" position={Position.Left} className="!h-3 !w-3 !border-2 !border-white !bg-blue-500" />}
      <div className="flex items-center gap-3">
        <span className={`rounded-xl p-2 ${data.custom ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200' : 'bg-blue-50 text-blue-700'}`}><Icon aria-hidden="true" className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-900 dark:text-slate-50">{data.title}</span>
          <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{data.subtitle}</span>
        </span>
      </div>
      {data.change && <span className={`mb-2 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${data.change === 'added' ? 'bg-emerald-100 text-emerald-800' : data.change === 'changed' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-800'}`}>{changeLabel[data.change]}</span>}
      {(data.errors > 0 || data.warnings > 0) && !data.change && (
        <div className="mt-2 flex gap-1.5 text-[10px] font-semibold">
          {data.errors > 0 && <span className="rounded bg-red-100 px-1.5 py-0.5 text-red-800">{data.errors} to fix</span>}
          {data.warnings > 0 && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">{data.warnings} to check</span>}
        </div>
      )}
      {!data.custom && <Handle type="source" position={Position.Right} className="!h-3 !w-3 !border-2 !border-white !bg-blue-500" />}
    </div>
  )
})

const nodeTypes = { card: ResourceCard, module: ModuleNode }
type FlowNode = CardNode | ModuleFlowNode
// Modules found in the custom Bicep are a picture of that code. They are not part of the design and cannot be selected, moved or linked.
const detectedPrefix = 'detected:'

export interface CanvasSelection { kind: 'resource' | 'link' | 'custom'; id: string }

export function IacCanvas({ model, groupPath, loadModules, selection, issueCounts, disabled, marks, onSelect, onMove, onConnect }: {
  model: CanvasModel
  // The file the design is saved as, and a way to read local modules it names, so the modules found in its custom Bicep can be opened.
  groupPath: string
  loadModules?: LoadModules
  selection: CanvasSelection | null
  issueCounts: Map<string, { errors: number; warnings: number }>
  disabled: boolean
  marks?: { resources: Map<string, ChangeKind>; links: Map<string, ChangeKind> }
  onSelect: (selection: CanvasSelection | null) => void
  onMove: (id: string, position: { x: number; y: number }) => void
  onConnect: (source: string, target: string) => void
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const detected = useMemo(() => parseModules(model.customCode), [model.customCode])
  const toggle = useCallback((symbol: string) => setExpanded(current => { const next = new Set(current); if (next.has(symbol)) next.delete(symbol); else next.add(symbol); return next }), [])

  const derived = useMemo<FlowNode[]>(() => {
    const cards: FlowNode[] = model.resources.map(resource => ({
      id: resource.id,
      type: 'card',
      position: resource.position,
      selected: selection?.kind === 'resource' && selection.id === resource.id,
      ariaLabel: `Configure ${resource.id}`,
      data: {
        title: resource.id,
        subtitle: `${resource.module.split('/').slice(-1)[0].replace(/-/g, ' ')} · ${resource.version}`,
        module: resource.module,
        errors: issueCounts.get(resource.id)?.errors ?? 0,
        warnings: issueCounts.get(resource.id)?.warnings ?? 0,
        custom: false,
        change: marks?.resources.get(resource.id),
      },
    }))
    if (model.customCode.trim()) {
      cards.push({
        id: customNodeId,
        type: 'card',
        position: model.customPosition ?? { x: 80, y: 80 + Math.ceil(model.resources.length / 3) * 200 },
        selected: selection?.kind === 'custom',
        ariaLabel: 'View custom Bicep',
        connectable: false,
        data: { title: 'Custom Bicep', subtitle: `${model.customCode.trim().split('\n').length} lines kept as written`, module: '', errors: issueCounts.get('custom')?.errors ?? 0, warnings: 0, custom: true },
      })
      const custom = model.customPosition ?? { x: 80, y: 80 + Math.ceil(model.resources.length / 3) * 200 }
      // Below the custom Bicep card and flowing downward, which fits a canvas that shares the page with the details panel.
      const { placed } = layoutModules(detected, { origin: { x: custom.x, y: custom.y + 130 }, expanded, collapsedHeight: moduleCardHeight, expandedHeight: moduleExpandedHeight, columnWidth: moduleCardWidth + 40, gap: 28, direction: 'down' })
      for (const item of detected) {
        const at = placed.find(entry => entry.symbol === item.symbol) as { x: number; y: number }
        cards.push({
          id: `${detectedPrefix}${item.symbol}`, type: 'module', position: { x: at.x, y: at.y }, draggable: false, selectable: false, connectable: false,
          data: { module: item, templatePath: groupPath, expanded: expanded.has(item.symbol), onToggle: () => toggle(item.symbol), loadModules, origin: 'custom Bicep', direction: 'down' },
        })
      }
    }
    return cards
  }, [model.resources, model.customCode, model.customPosition, selection, issueCounts, marks, detected, expanded, groupPath, loadModules, toggle])

  const [nodes, setNodes] = useState<FlowNode[]>(derived)
  useEffect(() => setNodes(derived), [derived])

  const detectedEdges = useMemo<Edge[]>(() => moduleEdges(detected).map(edge => ({
    id: `${detectedPrefix}${edge.from}->${edge.to}:${edge.kind}`, source: `${detectedPrefix}${edge.from}`, target: `${detectedPrefix}${edge.to}`, selectable: false, focusable: false,
    style: { stroke: '#64748b', strokeWidth: 1.5, ...(edge.kind === 'dependsOn' ? { strokeDasharray: '5 4' } : {}) }, markerEnd: { type: MarkerType.ArrowClosed, color: '#64748b' },
    label: edge.kind === 'dependsOn' ? 'depends on' : 'uses outputs', labelStyle: { fontSize: 10, fill: '#475569' }, labelBgStyle: { fill: '#ffffff', fillOpacity: 0.9 }, labelBgPadding: [4, 2] as [number, number],
  })), [detected])

  const edges = useMemo<Edge[]>(() => [...model.links.map(link => {
    const selected = selection?.kind === 'link' && selection.id === link.id
    const errors = issueCounts.get(link.id)?.errors ?? 0
    const change = marks?.links.get(link.id)
    const color = change === 'removed' ? '#dc2626' : change === 'added' ? '#059669' : change === 'changed' ? '#d97706' : errors ? '#dc2626' : selected ? '#2563eb' : link.rule === 'role-assignment' ? '#7c3aed' : '#0f766e'
    return {
      id: link.id,
      source: link.source,
      target: link.target,
      label: `${change ? `${changeLabel[change]}: ` : ''}${ruleInfo[link.rule].label}`,
      selected,
      ariaLabel: `${ruleInfo[link.rule].label} from ${link.source} to ${link.target}`,
      animated: link.rule === 'private-endpoint',
      zIndex: 1001,
      style: { stroke: color, strokeWidth: selected ? 3 : 2, ...(link.rule === 'role-assignment' || change === 'removed' ? { strokeDasharray: '6 4' } : {}) },
      markerEnd: { type: MarkerType.ArrowClosed, color },
      labelStyle: { fontSize: 11, fontWeight: 600, fill: color },
      labelBgStyle: { fill: '#ffffff', fillOpacity: 0.95 },
      labelBgPadding: [6, 3] as [number, number],
      labelBgBorderRadius: 6,
    }
  }), ...detectedEdges], [model.links, selection, issueCounts, marks, detectedEdges])

  const select = (id: string) => onSelect(id === customNodeId ? { kind: 'custom', id } : { kind: 'resource', id })

  return (
    <div
      className="iac-canvas relative h-[560px] overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-950"
      onKeyUp={event => {
        if (disabled || (event.key !== 'Enter' && event.key !== ' ') || !(event.target instanceof HTMLElement)) return
        const node = event.target.closest<HTMLElement>('.react-flow__node')
        const edge = event.target.closest<HTMLElement>('.react-flow__edge')
        if (node?.dataset.id) { if (!node.dataset.id.startsWith(detectedPrefix)) select(node.dataset.id) }
        else if (edge?.dataset.id && !edge.dataset.id.startsWith(detectedPrefix)) onSelect({ kind: 'link', id: edge.dataset.id })
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={(changes: NodeChange<FlowNode>[]) => setNodes(current => applyNodeChanges(changes.filter(change => change.type !== 'remove' && change.type !== 'select'), current))}
        onNodeDragStop={(_, node) => { if (!node.id.startsWith(detectedPrefix)) onMove(node.id, { x: Math.round(node.position.x), y: Math.round(node.position.y) }) }}
        onNodeClick={(_, node) => { if (!disabled && !node.id.startsWith(detectedPrefix)) select(node.id) }}
        onEdgeClick={(_, edge) => { if (!disabled && !edge.id.startsWith(detectedPrefix)) onSelect({ kind: 'link', id: edge.id }) }}
        onPaneClick={() => onSelect(null)}
        onConnect={(connection: Connection) => { if (!disabled && connection.source && connection.target) onConnect(connection.source, connection.target) }}
        connectionMode={ConnectionMode.Loose}
        nodesDraggable={!disabled}
        nodesConnectable={!disabled}
        edgesFocusable
        deleteKeyCode={null}
        minZoom={0.2}
        maxZoom={2}
        fitView
        fitViewOptions={{ maxZoom: 1, padding: 0.2 }}
        aria-label="IaC group canvas"
      >
        <Background gap={24} size={1} color="#cbd5e1" />
        <Controls showInteractive={false} />
      </ReactFlow>
      {detected.length > 0 && <p className="pointer-events-none absolute left-3 top-3 z-10 rounded-md bg-white/90 px-2 py-1 text-[11px] text-slate-600 shadow-sm dark:bg-slate-900/90 dark:text-slate-300">{detected.length} module{detected.length === 1 ? '' : 's'} found in the custom Bicep. Open a card for its details; edit them in Code view.</p>}
      {model.resources.length === 0 && !model.customCode.trim() && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8 text-center">
          <div className="rounded-2xl border border-slate-200 bg-white/95 p-6 shadow-sm dark:border-slate-700 dark:bg-slate-900/95">
            <p className="font-semibold">Your canvas is ready</p>
            <p className="mt-1 max-w-xs text-sm text-slate-500 dark:text-slate-400">Choose <strong>Add resource</strong> to place Azure Verified Modules, then drag between cards to link them.</p>
          </div>
        </div>
      )}
    </div>
  )
}
