'use client'

import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { CanvasModel } from '@/lib/canvas/model'
import { removeResourceGroup, setDeploymentScope, addResourceGroup, renameResourceGroup } from '@/lib/canvas/scope'

export function ScopePanel({ model, onChange }: { model: CanvasModel; onChange: (update: (current: CanvasModel) => CanvasModel) => void }) {
  const [name, setName] = useState('')
  const subscription = model.scope === 'subscription'
  const groups = model.resourceGroups ?? []
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-900">
      <p className="font-semibold">Deployment scope</p>
      <label htmlFor="deployment-scope" className="sr-only">Deployment scope</label>
      <select id="deployment-scope" value={subscription ? 'subscription' : 'resourceGroup'}
        onChange={event => onChange(current => setDeploymentScope(current, event.target.value === 'subscription' ? 'subscription' : 'resourceGroup'))}
        className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-950">
        <option value="resourceGroup">Resource group (deploy into one group)</option>
        <option value="subscription">Subscription (modules choose a resource group)</option>
      </select>
      {subscription && (
        <>
          <p className="text-slate-600 dark:text-slate-400">Each module deploys into one of these existing resource groups. These are the names in the primary parameter file. Each parameter file can point at different groups in the Parameters section.</p>
          <ul className="space-y-1">
            {groups.map(group => (
              <li key={group.id} className="flex items-center gap-2">
                <span className="w-20 shrink-0 truncate font-mono text-[11px]" title={group.id}>{group.id}</span>
                <Input aria-label={`Name of ${group.id}`} defaultValue={group.name}
                  onBlur={event => { const value = event.target.value.trim(); if (value && value !== group.name) onChange(current => renameResourceGroup(current, group.id, value)) }} />
                <button type="button" aria-label={`Remove ${group.id}`} onClick={() => onChange(current => removeResourceGroup(current, group.id))} className="rounded p-1 hover:bg-slate-200 dark:hover:bg-slate-800"><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Input aria-label="New resource group name" placeholder="Existing resource group name" value={name} onChange={event => setName(event.target.value)} />
            <Button type="button" size="sm" disabled={!/^[A-Za-z0-9._()-]{1,90}$/.test(name.trim())} onClick={() => { onChange(current => addResourceGroup(current, name.trim())); setName('') }}>Add</Button>
          </div>
        </>
      )}
    </div>
  )
}
