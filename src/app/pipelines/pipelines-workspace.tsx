'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import type { OidcRequest, Pipeline } from '@/lib/pipelines/store'
import { Badge, api, card, when } from './shared'

interface Row { pipeline: Pipeline; request: { id: string; status: OidcRequest['status']; appName: string } | null; projectName: string }
interface Requests { mine: OidcRequest[]; review: OidcRequest[]; pending: number; isOwner: boolean }
type Tab = 'pipelines' | 'mine' | 'review'

// A person's pipelines across their projects, the access requests they made, and for owners the requests waiting for them.
export function PipelinesWorkspace() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [requests, setRequests] = useState<Requests | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<Tab>('pipelines')

  useEffect(() => {
    let active = true
    Promise.all([api<{ pipelines: Row[] }>('/api/pipelines'), api<Requests>('/api/oidc-requests')]).then(([pipelines, list]) => {
      if (!active) return
      if (!pipelines.ok) setError(pipelines.error); else setRows(pipelines.data.pipelines)
      if (list.ok) { setRequests(list.data); if (list.data.pending > 0 && list.data.isOwner) setTab('review') }
    })
    return () => { active = false }
  }, [])

  const tabs: Array<[Tab, string]> = [['pipelines', `My pipelines${rows ? ` (${rows.length})` : ''}`], ['mine', `My requests${requests ? ` (${requests.mine.length})` : ''}`], ...(requests?.isOwner ? [['review', `To review${requests.pending ? ` (${requests.pending})` : ''}`] as [Tab, string]] : [])]
  const requestRow = (request: OidcRequest, who: boolean) => (
    <li key={request.id}>
      <Link href={`/pipelines/requests/${request.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-slate-50 dark:hover:bg-slate-800">
        <span className="min-w-0">
          <span className="block truncate font-medium">{request.appName}</span>
          <span className="block text-xs text-slate-500">{who ? `${request.requestedByName} · ` : ''}{request.role} on {request.scopeKind === 'subscription' ? 'a subscription' : `resource group ${request.resourceGroup}`} · {when(request.createdAt)}</span>
        </span>
        <Badge kind="request" status={request.status} />
      </Link>
    </li>
  )

  return (
    <AppShell>
      <main className="max-w-5xl px-6 py-8 lg:px-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Pipelines</h1>
            <p className="mt-2 max-w-2xl text-slate-600 dark:text-slate-300">Deploy your Bicep from GitHub Actions. A pipeline is a workflow saved to your repository as a pull request, signing in to Azure with OpenID Connect instead of a password.</p>
          </div>
          <Link href="/pipelines/new" className="inline-flex h-10 items-center gap-2 rounded-md bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700"><Plus aria-hidden="true" className="h-4 w-4" /> New pipeline</Link>
        </div>
        {error && <p role="alert" className="mt-4 text-sm text-red-700 dark:text-red-400">{error}</p>}

        <div role="tablist" aria-label="Pipelines" className="mt-6 flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">
          {tabs.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? 'border-blue-600 text-blue-700 dark:text-blue-400' : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-300'}`}>{label}</button>
          ))}
        </div>

        <div role="tabpanel" className="mt-4">
          {tab === 'pipelines' && (!rows ? <p role="status" className="text-sm text-slate-500">Loading...</p> : rows.length === 0 ? (
            <div className={`${card} text-center`}><p className="font-medium">No pipelines yet</p><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Pick a template from the gallery and answer a few questions. It takes about a minute.</p></div>
          ) : (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {rows.map(({ pipeline, projectName, request }) => (
                <li key={pipeline.id}>
                  <Link href={`/pipelines/${pipeline.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-slate-50 dark:hover:bg-slate-800">
                    <span className="min-w-0"><span className="block truncate font-medium">{pipeline.name}</span><span className="block text-xs text-slate-500">{projectName} · {pipeline.createdByName} · updated {when(pipeline.updatedAt)}{request && request.status === 'pending' ? ' · waiting for an owner' : ''}</span></span>
                    <Badge kind="pipeline" status={pipeline.status} />
                  </Link>
                </li>
              ))}
            </ul>
          ))}
          {tab === 'mine' && (!requests ? <p role="status" className="text-sm text-slate-500">Loading...</p> : requests.mine.length === 0 ? <div className={`${card} text-center text-sm text-slate-600 dark:text-slate-300`}>You have not asked for Azure access. When a pipeline needs an identity, you can request one from an organization owner.</div> : (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">{requests.mine.map(request => requestRow(request, false))}</ul>
          ))}
          {tab === 'review' && requests && (requests.review.length === 0 ? <div className={`${card} text-center text-sm text-slate-600 dark:text-slate-300`}>No requests to review.</div> : (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">{requests.review.map(request => requestRow(request, true))}</ul>
          ))}
        </div>
      </main>
    </AppShell>
  )
}
