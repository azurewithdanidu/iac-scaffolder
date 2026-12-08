'use client'

import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, selectClass } from './shared'

const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Where a pipeline gets its Azure identity: IDs the person already has, or a request that an organization owner answers on the same page.
export function IdentityStep({ pipelineId, projectId, branch, scopeKind, resourceGroup, onHave, onRequested }: {
  pipelineId: string
  projectId: string
  branch: string
  scopeKind: 'resourceGroup' | 'subscription'
  resourceGroup?: string
  onHave: () => void
  onRequested: (requestId: string) => void
}) {
  const [mode, setMode] = useState<'have' | 'request'>('have')
  const [tenantId, setTenantId] = useState('')
  const [subscriptionId, setSubscriptionId] = useState('')
  const [clientId, setClientId] = useState('')
  const [purpose, setPurpose] = useState('prod')
  const [role, setRole] = useState<'Owner' | 'Contributor'>('Owner')
  const [justification, setJustification] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const valid = (value: string) => guid.test(value.trim())
  async function save(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const result = mode === 'have'
      ? await api(`/api/pipelines/${pipelineId}`, 'PATCH', { azure: { tenantId: tenantId.trim(), subscriptionId: subscriptionId.trim(), clientId: clientId.trim() } })
      : await api<{ request: { id: string } }>('/api/oidc-requests', 'POST', {
        projectId, pipelineId, purpose, branch, tenantId: tenantId.trim(), subscriptionId: subscriptionId.trim(), scopeKind, ...(scopeKind === 'resourceGroup' ? { resourceGroup } : {}), role, justification,
      })
    setBusy(false)
    if (!result.ok) { setError(result.error); return }
    if (mode === 'have') onHave(); else onRequested((result.data as { request: { id: string } }).request.id)
  }

  const ready = valid(tenantId) && valid(subscriptionId) && (mode === 'request' ? justification.trim().length >= 10 && /^[a-z0-9][a-z0-9-]{0,23}$/.test(purpose) : valid(clientId))
  return (
    <form onSubmit={save} className="space-y-4">
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">Where the identity comes from</legend>
        {([['have', 'I have these', 'You already have an app registration for this repository. Enter its tenant, subscription and application (client) ID.'], ['request', 'Ask an organization owner', 'An owner creates the app, trusts this repository and gives it access, then sends the IDs back on the request.']] as const).map(([key, title, text]) => (
          <label key={key} className={`flex cursor-pointer gap-3 rounded-lg border p-3 text-sm ${mode === key ? 'border-blue-600 bg-blue-50 dark:bg-blue-950' : 'border-slate-300 dark:border-slate-600'}`}>
            <input type="radio" name="identity-mode" checked={mode === key} onChange={() => { setMode(key); setError('') }} className="mt-1" />
            <span><span className="block font-semibold">{title}</span><span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-300">{text}</span></span>
          </label>
        ))}
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <div><label htmlFor="id-tenant" className="mb-1 block text-sm font-medium">Directory (tenant) ID</label><Input id="id-tenant" value={tenantId} onChange={event => setTenantId(event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" spellCheck={false} /></div>
        <div><label htmlFor="id-subscription" className="mb-1 block text-sm font-medium">Subscription ID</label><Input id="id-subscription" value={subscriptionId} onChange={event => setSubscriptionId(event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" spellCheck={false} /></div>
        {mode === 'have' && <div className="sm:col-span-2"><label htmlFor="id-client" className="mb-1 block text-sm font-medium">Application (client) ID</label><Input id="id-client" value={clientId} onChange={event => setClientId(event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" spellCheck={false} /></div>}
      </div>
      <p className="text-xs text-slate-500">Find the tenant and subscription with <span className="font-mono">az account show</span>. These IDs are not secrets; they are written into the workflow.</p>

      {mode === 'request' && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label htmlFor="id-purpose" className="mb-1 block text-sm font-medium">Purpose</label><Input id="id-purpose" value={purpose} onChange={event => setPurpose(event.target.value.toLowerCase())} maxLength={24} /><p className="mt-1 text-xs text-slate-500">Part of the app name. A repository can have several apps, one for each purpose.</p></div>
            <div><label htmlFor="id-role" className="mb-1 block text-sm font-medium">Role</label>
              <select id="id-role" value={role} onChange={event => setRole(event.target.value as 'Owner' | 'Contributor')} className={selectClass}><option value="Owner">Owner</option><option value="Contributor">Contributor</option></select></div>
          </div>
          {role === 'Owner' && <p className="flex gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100"><AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /><span><strong>Owner</strong> can change everything in its scope and grant access to others. Anyone who can merge to <span className="font-mono">{branch}</span> can use it through the workflow. Contributor is enough unless the Bicep creates role assignments.</span></p>}
          <div><label htmlFor="id-justification" className="mb-1 block text-sm font-medium">Why is this needed?</label><textarea id="id-justification" rows={3} maxLength={500} value={justification} onChange={event => setJustification(event.target.value)} placeholder="What the pipeline deploys, and where." className="w-full rounded-md border border-slate-300 bg-white p-2 text-sm dark:border-slate-600 dark:bg-slate-950" /></div>
          <p className="text-xs text-slate-500">The access is for this repository on <span className="font-mono">{branch}</span>, {scopeKind === 'resourceGroup' ? <>on resource group <span className="font-mono">{resourceGroup}</span></> : 'on the subscription'}.</p>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      <Button type="submit" disabled={busy || !ready}>{busy ? 'Saving...' : mode === 'have' ? 'Use these IDs' : 'Send the request'}</Button>
    </form>
  )
}
