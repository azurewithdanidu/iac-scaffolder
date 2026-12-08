'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ExternalLink, GitPullRequest } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import type { OidcRequest, Pipeline } from '@/lib/pipelines/store'
import { IdentityStep } from '../identity-step'
import { Badge, CopyButton, api, card } from '../shared'

interface Detail {
  pipeline: Pipeline
  request: { id: string; status: OidcRequest['status']; appName: string; role: string; clientId: string | null; decisionNote: string | null } | null
  projectName: string
  canChange: boolean
  problems: string[]
  preview: { path: string; content: string } | null
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="grid grid-cols-[11rem_minmax(0,1fr)] gap-3 py-1.5 text-sm"><dt className="text-slate-500 dark:text-slate-400">{label}</dt><dd className="min-w-0 break-words font-mono text-xs leading-6">{children}</dd></div>

export function PipelineDetail({ id }: { id: string }) {
  const router = useRouter()
  const [detail, setDetail] = useState<Detail | null>(null)
  const [error, setError] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<{ url: string; number: number } | null>(null)

  const load = useCallback(async () => {
    const result = await api<Detail>(`/api/pipelines/${id}`)
    if (result.ok) setDetail(result.data); else setError(result.error)
  }, [id])
  useEffect(() => { load() }, [load])

  async function openPullRequest() {
    setBusy(true); setError(''); setCode('')
    const result = await api<{ pullRequestUrl: string; pullRequestNumber: number }>(`/api/pipelines/${id}/pull-request`, 'POST', {})
    setBusy(false)
    if (!result.ok) { setError(result.error); setCode(result.code ?? ''); return }
    setSaved({ url: result.data.pullRequestUrl, number: result.data.pullRequestNumber })
    load()
  }

  async function remove() {
    if (!window.confirm('Delete this pipeline? Nothing has been saved to the repository.')) return
    const result = await api(`/api/pipelines/${id}`, 'DELETE')
    if (result.ok) router.replace('/pipelines'); else setError(result.error)
  }

  if (!detail) return <AppShell><main className="px-6 py-8 lg:px-8">{error ? <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p> : <p role="status" className="text-sm text-slate-500">Loading...</p>}</main></AppShell>
  const { pipeline, request, preview, problems } = detail
  const config = pipeline.config as Record<string, string | string[] | undefined>
  return (
    <AppShell>
      <main className="max-w-4xl px-6 py-8 lg:px-8">
        <Link href="/pipelines" className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline dark:text-blue-400"><ArrowLeft aria-hidden="true" className="h-4 w-4" /> Pipelines</Link>
        <div className="mt-4 flex flex-wrap items-center gap-3"><h1 className="text-3xl font-semibold tracking-tight">{pipeline.name}</h1><Badge kind="pipeline" status={pipeline.status} /></div>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{detail.projectName} · made by {pipeline.createdByName}</p>
        {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}{code === 'workflows-permission' && <> See <span className="font-mono">docs/github-app.md</span>.</>}</p>}
        {saved && (
          <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
            Pull request #{saved.number} was opened with the workflow. A project admin approves it under Approvals; merging it does not deploy anything by itself.{' '}
            <a href={saved.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium underline">View on GitHub <ExternalLink aria-hidden="true" className="h-3 w-3" /></a>{' · '}
            <Link href={`/projects/${pipeline.projectId}/approvals`} className="font-medium underline">Approvals</Link>
          </p>
        )}

        <section className={`${card} mt-6`} aria-labelledby="p-settings">
          <h2 id="p-settings" className="text-lg font-semibold">What it deploys</h2>
          <dl className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
            <Row label="Template">{String(config.bicepPath)}</Row>
            <Row label="Parameters">{config.parametersPath ? String(config.parametersPath) : 'inside the template'}</Row>
            <Row label="Deployment stack">{String(config.stackName)} · {config.scope === 'subscription' ? `subscription, ${config.location}` : `resource group ${config.resourceGroup}`}</Row>
            <Row label="Removed resources">{config.actionOnUnmanage === 'delete' ? 'deleted from Azure' : 'left in Azure (detach)'}</Row>
            <Row label="Protection">{String(config.denySettingsMode)}</Row>
            <Row label="Deploys when">a change is merged to {String(config.branch)}</Row>
          </dl>
        </section>

        <section className={`${card} mt-6`} aria-labelledby="p-identity">
          <h2 id="p-identity" className="text-lg font-semibold">Azure identity</h2>
          {pipeline.status === 'draft' && detail.canChange && (
            <div className="mt-3">
              {request && <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">Your last request was {request.status}{request.decisionNote ? `: ${request.decisionNote}` : ''}. You can enter IDs you have, or ask again.</p>}
              <IdentityStep pipelineId={pipeline.id} projectId={pipeline.projectId} branch={String(config.branch)} scopeKind={config.scope === 'subscription' ? 'subscription' : 'resourceGroup'} resourceGroup={String(config.resourceGroup ?? '')} onHave={load} onRequested={requestId => router.push(`/pipelines/requests/${requestId}`)} />
            </div>
          )}
          {pipeline.status === 'draft' && !detail.canChange && <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">This pipeline has no Azure identity yet. Its maker adds one.</p>}
          {pipeline.status === 'waiting-for-access' && request && (
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">Waiting for an organization owner to answer <Link href={`/pipelines/requests/${request.id}`} className="font-medium text-blue-700 underline dark:text-blue-400">{request.appName}</Link>. You will be notified; the IDs then appear here.</p>
          )}
          {pipeline.azureClientId && (
            <dl className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
              <Row label="Application (client) ID">{pipeline.azureClientId}</Row><Row label="Directory (tenant) ID">{pipeline.azureTenantId}</Row><Row label="Subscription ID">{pipeline.azureSubscriptionId}</Row>
              {request && <Row label="Access request"><Link href={`/pipelines/requests/${request.id}`} className="font-sans text-blue-700 underline dark:text-blue-400">{request.appName}</Link> ({request.role})</Row>}
            </dl>
          )}
        </section>

        {(preview || (pipeline.status === 'ready' && problems.length > 0)) && (
          <section className={`${card} mt-6`} aria-labelledby="p-workflow">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="p-workflow" className="text-lg font-semibold">The workflow</h2>{preview && <CopyButton text={preview.content} />}</div>
            {preview ? (
              <>
                <p className="mt-1 break-all font-mono text-xs text-slate-500">{preview.path}</p>
                <pre tabIndex={0} aria-label="Generated workflow" className="mt-3 max-h-[28rem] overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-5 dark:border-slate-700 dark:bg-slate-950">{preview.content}</pre>
              </>
            ) : <ul className="mt-2 list-disc pl-5 text-sm text-red-800 dark:text-red-300">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>}
          </section>
        )}

        <div className="mt-6 flex flex-wrap gap-2">
          {pipeline.status === 'ready' && detail.canChange && <Button onClick={openPullRequest} disabled={busy || !preview}><GitPullRequest aria-hidden="true" className="mr-2 h-4 w-4" />{busy ? 'Opening...' : 'Open pull request'}</Button>}
          {pipeline.prNumber && pipeline.status !== 'ready' && <Link href={`/projects/${pipeline.projectId}/approvals`} className="inline-flex h-10 items-center rounded-md border border-slate-300 px-4 text-sm font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">Pull request #{pipeline.prNumber} in Approvals</Link>}
          {(pipeline.status === 'draft' || pipeline.status === 'waiting-for-access') && detail.canChange && <Button variant="outline" onClick={remove}>Delete pipeline</Button>}
        </div>
      </main>
    </AppShell>
  )
}
