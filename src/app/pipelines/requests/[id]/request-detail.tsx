'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { AlertTriangle, ArrowLeft, CheckCircle2, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { RunbookStep } from '@/lib/pipelines/runbook'
import type { OidcRequest } from '@/lib/pipelines/store'
import { Badge, CopyButton, api, card, when } from '../../shared'

interface View {
  request: OidcRequest
  scope: string
  canDecide: boolean
  canRevoke: boolean
  azureSignIn: boolean
  runbook?: { steps: RunbookStep[]; script: string; credential: { name: string; issuer: string; subject: string; audiences: string[] } }
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="grid gap-1 py-1.5 text-sm sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)] sm:gap-3"><dt className="text-slate-500 dark:text-slate-400">{label}</dt><dd className="min-w-0 break-words font-mono text-xs leading-6">{children}</dd></div>

export function RequestDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const outcome = useSearchParams().get('azure')
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [clientId, setClientId] = useState('')
  const [approveNote, setApproveNote] = useState('')
  const [note, setNote] = useState('')
  const [azureExpires, setAzureExpires] = useState<number | null>(null)
  const [azureCreated, setAzureCreated] = useState(false)

  const load = useCallback(async () => {
    const result = await api<View>(`/api/oidc-requests/${id}`)
    if (!result.ok) { setError(result.error); return }
    setView(result.data)
    if (result.data.canDecide && result.data.azureSignIn) {
      const session = await api<{ expires: number | null }>(`/api/azure-provisioning/session?requestId=${encodeURIComponent(id)}`)
      if (session.ok) setAzureExpires(session.data.expires); else setError(session.error)
    } else setAzureExpires(null)
  }, [id])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!azureExpires) return
    const timer = window.setTimeout(() => setAzureExpires(null), Math.max(0, azureExpires - Date.now()))
    return () => window.clearTimeout(timer)
  }, [azureExpires])

  async function createInAzure() {
    setBusy(true); setError('')
    const result = await api(`/api/azure-provisioning/session?requestId=${encodeURIComponent(id)}`, 'POST', {})
    setAzureExpires(null)
    if (!result.ok) setError(result.error); else setAzureCreated(true)
    await load()
    onChanged()
    setBusy(false)
  }

  async function act(action: 'approve' | 'reject' | 'cancel' | 'revoke', body: object) {
    setBusy(true); setError('')
    const result = await api<View>(`/api/oidc-requests/${id}/${action}`, 'POST', body)
    setBusy(false)
    if (!result.ok) { setError(result.error); return }
    setView(result.data)
    onChanged()
  }

  if (!view) return <div>{error ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p> : <p role="status" className="text-sm text-slate-500">Loading...</p>}</div>
  const { request } = view
  const risky = request.role === 'Owner' || request.scopeKind === 'subscription'
  const decided = request.status !== 'pending'
  return (
      <div className="min-w-0">
        <Link href="/pipelines" className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline dark:text-blue-400"><ArrowLeft aria-hidden="true" className="h-4 w-4" /> Pipelines</Link>
        <div className="mt-4 flex flex-wrap items-center gap-3"><h2 className="break-all text-2xl font-semibold tracking-tight">{request.appName}</h2><Badge kind="request" status={request.status} /></div>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Asked by {request.requestedByName} on {when(request.createdAt)}.{request.pipelineId && <> <Link href={`/pipelines/${request.pipelineId}`} className="font-medium text-blue-700 underline dark:text-blue-400">View the pipeline</Link>.</>}</p>

        {(outcome === 'done' || azureCreated) && <p role="status" className="mt-4 flex items-center gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100"><CheckCircle2 aria-hidden="true" className="h-4 w-4" /> The identity was created in Azure and the details are below.</p>}
        {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
        {request.lastError && request.status === 'pending' && (
          <div role="alert" className="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100">
            <p className="flex items-center gap-2 font-semibold"><XCircle aria-hidden="true" className="h-4 w-4" /> It was not created</p><p className="mt-1">{request.lastError}</p>
            {request.steps.length > 0 && <p className="mt-2 text-xs">Already created, and found again next time: {request.steps.join('; ')}.</p>}
          </div>
        )}

        <section className={`${card} mt-6`} aria-labelledby="r-asked">
          <h3 id="r-asked" className="text-lg font-semibold">What is asked for</h3>
          <dl className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
            <Row label="Repository">{request.githubOwner}/{request.githubRepo} on the {request.branch} branch</Row>
            <Row label="Trusted identity">{request.subject}</Row>
            <Row label="Tenant">{request.tenantId}</Row>
            <Row label="Subscription">{request.subscriptionId}</Row>
            <Row label="Scope">{view.scope}</Row>
            <Row label="Role"><span className={request.role === 'Owner' ? 'font-semibold text-red-700 dark:text-red-400' : ''}>{request.role}</span></Row>
            <Row label="Why"><span className="font-sans text-sm">{request.justification}</span></Row>
          </dl>
          {risky && request.status === 'pending' && <p className="mt-3 flex gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100"><AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /><span>{request.role === 'Owner' ? <><strong>Owner</strong> can change everything in this scope and grant access to others. </> : null}{request.scopeKind === 'subscription' ? 'The scope is a whole subscription. ' : ''}Anyone who can merge to <span className="font-mono">{request.branch}</span> can use this identity through the workflow, so keep branch protection on.</span></p>}
        </section>

        {request.status === 'approved' && (
          <section className={`${card} mt-6`} aria-labelledby="r-result">
            <h3 id="r-result" className="text-lg font-semibold">The identity</h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{request.method === 'azure' ? 'Created in Azure from CloudBlueprint' : 'Created by hand'} by {request.decidedByName} on {request.decidedAt ? when(request.decidedAt) : ''}. These IDs are not secrets.</p>
            <dl className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
              <Row label="Application (client) ID"><span className="mr-2">{request.clientId}</span><CopyButton text={request.clientId ?? ''} /></Row>
              <Row label="Directory (tenant) ID"><span className="mr-2">{request.grantedTenantId}</span><CopyButton text={request.grantedTenantId ?? ''} /></Row>
              <Row label="Subscription ID"><span className="mr-2">{request.grantedSubscriptionId}</span><CopyButton text={request.grantedSubscriptionId ?? ''} /></Row>
              <Row label="Role">{request.grantedRole} at {view.scope}</Row>
              {request.decisionNote && <Row label="Note"><span className="font-sans text-sm">{request.decisionNote}</span></Row>}
            </dl>
            {request.steps.length > 0 && <ul className="mt-3 list-disc pl-5 text-xs text-slate-600 dark:text-slate-300">{request.steps.map(step => <li key={step}>{step}</li>)}</ul>}
          </section>
        )}
        {(request.status === 'rejected' || request.status === 'revoked') && <section className={`${card} mt-6`}><h3 className="text-lg font-semibold">{request.status === 'rejected' ? 'Why it was rejected' : 'Why it was revoked'}</h3><p className="mt-1 text-sm">{request.decisionNote}</p><p className="mt-1 text-xs text-slate-500">{request.decidedByName}{request.decidedAt ? `, ${when(request.decidedAt)}` : ''}</p>{request.status === 'revoked' && <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">Revoking records the decision here. CloudBlueprint does not delete anything in Azure: remove the role assignment, the federated credential and the app registration <span className="font-mono">{request.appName}</span> yourself.</p>}</section>}

        {view.canDecide && view.runbook && (
          <>
            <section className={`${card} mt-6`} aria-labelledby="r-create">
              <h3 id="r-create" className="text-lg font-semibold">What will be created</h3>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                <li>An app registration named <span className="font-mono text-xs">{request.appName}</span> and its service principal.</li>
                <li>A federated credential <span className="font-mono text-xs">{view.runbook.credential.name}</span> that trusts <span className="font-mono text-xs">{view.runbook.credential.issuer}</span> for <span className="font-mono text-xs">{view.runbook.credential.subject}</span>, audience <span className="font-mono text-xs">{view.runbook.credential.audiences[0]}</span>.</li>
                <li>The <strong className={request.role === 'Owner' ? 'text-red-700 dark:text-red-400' : ''}>{request.role}</strong> role at <span className="font-mono text-xs">{view.scope}</span>.</li>
              </ol>
            </section>

            <section className={`${card} mt-6`} aria-labelledby="r-azure">
              <h3 id="r-azure" className="text-lg font-semibold">Approve and create in Azure</h3>
              {view.azureSignIn ? (
                <>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">First sign in to Azure, then create the identity with your own rights. Your sign-in lasts five minutes. You need an Entra role that can create app registrations (Application Administrator or Cloud Application Administrator) and an Azure role that can assign roles at that scope (Owner, User Access Administrator or Role Based Access Control Administrator). A tenant administrator must have consented to the CloudBlueprint app once.</p>
                  <p role="status" className="mt-2 text-sm text-slate-600 dark:text-slate-300">{azureExpires ? 'Signed in to Azure for this request. Nothing has been created yet.' : 'Sign in to Azure before creating the identity.'}</p>
                  <div className="mt-3 flex flex-wrap gap-3">
                    <a href={`/api/oidc-requests/${id}/azure/start`} className="inline-flex h-10 items-center rounded-md bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700">Sign in to Azure</a>
                    <Button disabled={busy || !azureExpires} onClick={createInAzure}>{busy ? 'Creating...' : 'Create the identity'}</Button>
                  </div>
                </>
              ) : <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">The sign-in button appears once whoever runs CloudBlueprint creates its Azure sign-in app (<span className="font-mono">infra/setup-azure-provisioning.sh</span>, described in <span className="font-mono">docs/pipelines.md</span>). Until then, use the steps below.</p>}
            </section>

            <section className={`${card} mt-6`} aria-labelledby="r-manual">
              <h3 id="r-manual" className="text-lg font-semibold">Approve with details</h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Create it yourself, then send the IDs back.</p>
              <ol className="mt-3 space-y-3 text-sm">
                {view.runbook.steps.map((step, index) => (
                  <li key={step.title}>
                    <p className="font-medium">{index + 1}. {step.title}</p>
                    {step.detail && <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{step.detail}</p>}
                    {step.commands && <pre tabIndex={0} aria-label={`Commands for ${step.title}`} className="mt-1 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-xs leading-5 dark:border-slate-700 dark:bg-slate-950">{step.commands.join('\n')}</pre>}
                  </li>
                ))}
              </ol>
              <div className="mt-2"><CopyButton text={view.runbook.script} label="Copy the whole script" /></div>
              <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); act('approve', { clientId: clientId.trim(), tenantId: request.tenantId, subscriptionId: request.subscriptionId, ...(approveNote.trim() ? { note: approveNote.trim() } : {}) }) }}>
                <div className="sm:col-span-2"><label htmlFor="r-client" className="mb-1 block text-sm font-medium">Application (client) ID</label><Input id="r-client" value={clientId} onChange={event => setClientId(event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" spellCheck={false} /></div>
                <div><label htmlFor="r-tenant" className="mb-1 block text-sm font-medium">Directory (tenant) ID</label><Input id="r-tenant" value={request.tenantId} readOnly /></div>
                <div><label htmlFor="r-sub" className="mb-1 block text-sm font-medium">Subscription ID</label><Input id="r-sub" value={request.subscriptionId} readOnly /></div>
                <div className="sm:col-span-2"><label htmlFor="r-note" className="mb-1 block text-sm font-medium">Note for the requester (optional)</label><Input id="r-note" value={approveNote} onChange={event => setApproveNote(event.target.value)} maxLength={500} /></div>
                <div className="sm:col-span-2"><Button type="submit" disabled={busy || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientId.trim())}>Approve and send the IDs</Button></div>
              </form>
            </section>
          </>
        )}

        {view.canDecide && (
          <section className={`${card} mt-6`} aria-labelledby="r-reject">
            <h3 id="r-reject" className="text-lg font-semibold">Reject</h3>
            <label htmlFor="r-reason" className="mt-2 block text-sm font-medium">Reason (the requester sees it)</label>
            <Input id="r-reason" value={note} onChange={event => setNote(event.target.value)} maxLength={500} />
            <Button className="mt-3" variant="outline" disabled={busy || !note.trim()} onClick={() => act('reject', { note: note.trim() })}>Reject the request</Button>
          </section>
        )}
        {view.canRevoke && (
          <section className={`${card} mt-6`} aria-labelledby="r-revoke">
            <h3 id="r-revoke" className="text-lg font-semibold">Revoke</h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">This records that the access is withdrawn and tells the requester; its pipeline goes back to a draft. Remove the identity in Azure by hand.</p>
            <label htmlFor="r-why" className="mt-2 block text-sm font-medium">Reason</label>
            <Input id="r-why" value={note} onChange={event => setNote(event.target.value)} maxLength={500} />
            <Button className="mt-3" variant="outline" disabled={busy || !note.trim()} onClick={() => act('revoke', { note: note.trim() })}>Revoke the access</Button>
          </section>
        )}
        {!decided && !view.canDecide && (
          <div className="mt-6"><Button variant="outline" disabled={busy} onClick={() => { if (window.confirm('Withdraw this request?')) act('cancel', {}) }}>Withdraw the request</Button><p className="mt-2 text-xs text-slate-500">An organization owner has been told. You will be notified when it is decided.</p></div>
        )}
      </div>
  )
}
