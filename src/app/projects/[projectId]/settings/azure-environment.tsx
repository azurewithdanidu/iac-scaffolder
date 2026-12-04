'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Environment { tenantId: string; subscriptionId: string; resourceGroup: string; status: string; message: string; checkedAt: string }
interface Platform { name: string | null; principalId: string | null }

const labels: Record<string, string> = { connected: 'Connected', 'read-only': 'Read only', 'no-access': 'No access', 'not-found': 'Not found', unreachable: 'Unreachable' }

export function AzureEnvironmentSection({ projectId, isAdmin }: { projectId: string; isAdmin: boolean }) {
  const endpoint = `/api/projects/${projectId}/azure`
  const [environment, setEnvironment] = useState<Environment | null | undefined>(undefined)
  const [platform, setPlatform] = useState<Platform>({ name: null, principalId: null })
  const [form, setForm] = useState({ tenantId: '', subscriptionId: '', resourceGroup: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await fetch(endpoint, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load the Azure environment.')
      setEnvironment(data.environment)
      setPlatform(data.platform)
      if (data.environment) setForm({ tenantId: data.environment.tenantId, subscriptionId: data.environment.subscriptionId, resourceGroup: data.environment.resourceGroup })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to load the Azure environment.')
      setEnvironment(null)
    }
  }, [endpoint])
  useEffect(() => { load() }, [load])

  async function send(method: string, body?: object) {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'The request failed.')
      if (method === 'DELETE') { setEnvironment(null); setForm({ tenantId: '', subscriptionId: '', resourceGroup: '' }) } else setEnvironment(data.environment)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The request failed.')
    } finally {
      setBusy(false)
    }
  }

  const ok = environment?.status === 'connected'
  return (
    <section aria-labelledby="azure-heading" className="mt-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <h2 id="azure-heading" className="text-lg font-semibold">Azure environment</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">The resource group this project deploys to. CloudBlueprint reaches it with its own managed identity, so no passwords or keys are stored.</p>
      {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {environment === undefined && <p className="mt-3 text-sm text-slate-500" role="status">Loading…</p>}
      {environment && (
        <div className="mt-4 rounded-lg border border-slate-200 p-4 text-sm dark:border-slate-700">
          <p><span className={ok ? 'font-semibold text-green-700 dark:text-green-400' : 'font-semibold text-amber-700 dark:text-amber-400'}>{labels[environment.status] ?? environment.status}</span> · {environment.resourceGroup}</p>
          <p className="mt-1 text-slate-600 dark:text-slate-300">{environment.message}</p>
          <p className="mt-1 text-xs text-slate-500">Subscription {environment.subscriptionId} · checked {new Date(environment.checkedAt).toLocaleString()}</p>
          {isAdmin && <div className="mt-3 flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => send('POST')}>Check again</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => send('DELETE')}>Disconnect</Button>
          </div>}
        </div>
      )}
      {isAdmin && environment !== undefined && (
        <form className="mt-4 grid gap-3" onSubmit={event => { event.preventDefault(); send('PUT', form) }}>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
            <li>Create or pick a resource group in the Azure portal.</li>
            <li>Give {platform.name ? <strong>{platform.name}</strong> : 'the CloudBlueprint managed identity'}{platform.principalId ? <> (object ID <code>{platform.principalId}</code>)</> : null} the <strong>Reader</strong> role to connect, or <strong>Contributor</strong> to deploy.</li>
            <li>Enter the details below. CloudBlueprint checks access before it says connected.</li>
          </ol>
          <label className="text-sm font-medium">Tenant ID<Input value={form.tenantId} onChange={event => setForm({ ...form, tenantId: event.target.value.trim() })} required /></label>
          <label className="text-sm font-medium">Subscription ID<Input value={form.subscriptionId} onChange={event => setForm({ ...form, subscriptionId: event.target.value.trim() })} required /></label>
          <label className="text-sm font-medium">Resource group<Input value={form.resourceGroup} onChange={event => setForm({ ...form, resourceGroup: event.target.value.trim() })} required /></label>
          <div><Button type="submit" disabled={busy}>{busy ? 'Checking…' : environment ? 'Save and check' : 'Connect and check'}</Button></div>
        </form>
      )}
      {!isAdmin && environment === null && <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">A project admin has not connected an Azure environment yet.</p>}
    </section>
  )
}
