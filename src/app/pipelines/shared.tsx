'use client'

import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { OidcRequest, Pipeline } from '@/lib/pipelines/store'

// Calls the app's own API from the browser and returns what it said, or the reason it refused.
export async function api<T = Record<string, unknown>>(url: string, method = 'GET', body?: object): Promise<{ ok: true; data: T } | { ok: false; error: string; code?: string }> {
  try {
    const response = await fetch(url, { method, cache: 'no-store', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
    const data = await response.json().catch(() => ({})) as T & { error?: string; code?: string }
    return response.ok ? { ok: true, data } : { ok: false, error: data.error || 'The request failed.', code: data.code }
  } catch {
    return { ok: false, error: 'The server could not be reached. Try again.' }
  }
}

const pipelineLabels: Record<Pipeline['status'], { text: string; tone: string }> = {
  draft: { text: 'Draft', tone: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200' },
  'waiting-for-access': { text: 'Waiting for access', tone: 'bg-amber-100 text-amber-900' },
  ready: { text: 'Ready to save', tone: 'bg-blue-100 text-blue-900' },
  'pull-request-open': { text: 'Pull request open', tone: 'bg-violet-100 text-violet-900' },
  merged: { text: 'In the repository', tone: 'bg-emerald-100 text-emerald-900' },
}
const requestLabels: Record<OidcRequest['status'], { text: string; tone: string }> = {
  pending: { text: 'Waiting for an owner', tone: 'bg-amber-100 text-amber-900' },
  approved: { text: 'Approved', tone: 'bg-emerald-100 text-emerald-900' },
  rejected: { text: 'Rejected', tone: 'bg-red-100 text-red-900' },
  cancelled: { text: 'Cancelled', tone: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200' },
  revoked: { text: 'Revoked', tone: 'bg-red-100 text-red-900' },
}
export const Badge = ({ kind, status }: { kind: 'pipeline' | 'request'; status: string }) => {
  const label = (kind === 'pipeline' ? pipelineLabels : requestLabels)[status as never] as { text: string; tone: string } | undefined
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${label?.tone ?? ''}`}>{label?.text ?? status}</span>
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button type="button" onClick={async () => { await navigator.clipboard.writeText(text).catch(() => undefined); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
      className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-xs font-medium hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800">
      {copied ? <Check aria-hidden="true" className="h-3.5 w-3.5" /> : <Copy aria-hidden="true" className="h-3.5 w-3.5" />}{copied ? 'Copied' : label}
    </button>
  )
}

export const card = 'rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900'
export const selectClass = 'h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm dark:border-slate-600 dark:bg-slate-950'
export const when = (iso: string) => new Date(iso).toLocaleString()
