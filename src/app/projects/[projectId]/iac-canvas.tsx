'use client'

import { memo, useEffect, useMemo, useState } from 'react'
import {
  Background, ConnectionMode, Controls, Handle, MarkerType, Position, ReactFlow, applyNodeChanges,
  type Connection, type Edge, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react'
import { ruleInfo } from '@/lib/canvas/links'
import type { CanvasModel } from '@/lib/canvas/model'
import type { ChangeKind } from '@/lib/canvas/preview'
import { CustomCodeIcon, moduleIcon } from './canvas/icons'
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

const nodeTypes = { card: ResourceCard }

export interface CanvasSelection { kind: 'resource' | 'link' | 'custom'; id: string }

export function IacCanvas({ model, selection, issueCounts, disabled, marks, onSelect, onMove, onConnect }: {
  model: CanvasModel
  selection: CanvasSelection | null
  issueCounts: Map<string, { errors: number; warnings: number }>
  disabled: boolean
  marks?: { resources: Map<string, ChangeKind>; links: Map<string, ChangeKind> }
  onSelect: (selection: CanvasSelection | null) => void
  onMove: (id: string, position: { x: number; y: number }) => void
  onConnect: (source: string, target: string) => void
}) {
  const derived = useMemo<CardNode[]>(() => {
    const cards: CardNode[] = model.resources.map(resource => ({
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
    }
    return cards
  }, [model.resources, model.customCode, model.customPosition, selection, issueCounts, marks])

  const [nodes, setNodes] = useState<CardNode[]>(derived)
  useEffect(() => setNodes(derived), [derived])

  const edges = useMemo<Edge[]>(() => model.links.map(link => {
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
  }), [model.links, selection, issueCounts, marks])

  const select = (id: string) => onSelect(id === customNodeId ? { kind: 'custom', id } : { kind: 'resource', id })

  return (
    <div
      className="iac-canvas relative h-[560px] overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-950"
      onKeyUp={event => {
        if (disabled || (event.key !== 'Enter' && event.key !== ' ') || !(event.target instanceof HTMLElement)) return
        const node = event.target.closest<HTMLElement>('.react-flow__node')
        const edge = event.target.closest<HTMLElement>('.react-flow__edge')
        if (node?.dataset.id) select(node.dataset.id)
        else if (edge?.dataset.id) onSelect({ kind: 'link', id: edge.dataset.id })
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={(changes: NodeChange<CardNode>[]) => setNodes(current => applyNodeChanges(changes.filter(change => change.type !== 'remove' && change.type !== 'select'), current))}
        onNodeDragStop={(_, node) => onMove(node.id, { x: Math.round(node.position.x), y: Math.round(node.position.y) })}
        onNodeClick={(_, node) => { if (!disabled) select(node.id) }}
        onEdgeClick={(_, edge) => { if (!disabled) onSelect({ kind: 'link', id: edge.id }) }}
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
