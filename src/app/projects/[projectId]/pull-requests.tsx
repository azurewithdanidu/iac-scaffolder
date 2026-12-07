'use client'

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, ExternalLink, GitPullRequest, Loader2, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface Submission {
  number: number
  groupPath: string
  submittedByName: string
  createdAt: string
  status: 'open' | 'merged' | 'rejected' | 'closed'
  decidedByName: string | null
  url: string
  headSha: string | null
  title: string | null
  mergeable: boolean | null
}

const statusLabel: Record<Submission['status'], string> = { open: 'Awaiting review', merged: 'Merged', rejected: 'Rejected', closed: 'Closed on GitHub' }

// `endpoint` points the list at another pull request API, such as the landing zone's, which takes the project in its path.
export function PullRequests({ projectId, refreshKey, canDecide, showEmpty = false, endpoint, onMerged }: { projectId: string; refreshKey: number; canDecide: boolean; showEmpty?: boolean; endpoint?: string; onMerged: () => void }) {
  const [submissions, setSubmissions] = useState<Submission[] | null>(null)
  const [admin, setAdmin] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<number | null>(null)
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const response = await fetch(endpoint ?? `/api/github/pulls?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) {
        // Repository setup problems are explained by the IaC groups section below.
        if (data.code === 'repository-not-linked' || data.code === 'github-not-connected' || data.code === 'github-not-configured') { setSubmissions([]); return }
        throw new Error(data.error || 'Unable to load pull requests.')
      }
      setSubmissions(data.submissions)
      setAdmin(!!data.canDecide)
    } catch (failure) {
      setSubmissions([])
      setError(failure instanceof Error ? failure.message : 'Unable to load pull requests.')
    }
  }, [projectId, endpoint])

  useEffect(() => { load() }, [load, refreshKey])

  async function decide(submission: Submission, action: 'merge' | 'reject') {
    const prompt = action === 'merge'
      ? `Approve and merge pull request #${submission.number} for ${submission.groupPath} into the default branch? Merging does not deploy infrastructure.`
      : `Reject pull request #${submission.number} and delete its branch?`
    if (!window.confirm(prompt)) return
    setBusy(submission.number)
    setError('')
    setMessage('')
    try {
      const response = await fetch(endpoint ?? '/api/github/pulls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, number: submission.number, action, ...(action === 'merge' ? { headSha: submission.headSha } : {}) }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'The decision could not be saved.')
      setMessage(action === 'merge' ? `Merged #${submission.number}. The group now shows the approved design.` : `Rejected #${submission.number}.`)
      await load()
      if (action === 'merge') onMerged()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The decision could not be saved.')
      await load()
    } finally {
      setBusy(null)
    }
  }

  if (!submissions || (submissions.length === 0 && !error && !showEmpty)) return null
  const open = submissions.filter(item => item.status === 'open')
  const recent = submissions.filter(item => item.status !== 'open').slice(0, 5)

  return (
    <section aria-labelledby="pr-heading" className="mt-6 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <h2 id="pr-heading" className="flex items-center gap-2 text-lg font-semibold"><GitPullRequest aria-hidden="true" className="h-5 w-5 text-violet-600" /> Changes for review</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{canDecide || admin ? 'Developers’ changes arrive as pull requests. Approve to merge or reject to close.' : 'Your changes are proposed as pull requests. A project admin approves them.'}</p>
      {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">{error}</p>}
      {message && <p role="status" className="mt-3 text-sm text-emerald-700 dark:text-emerald-400">{message}</p>}
      {open.length === 0 && !error && <p className="mt-3 text-sm text-slate-500">Nothing is waiting for review.</p>}
      <ul className="mt-3 space-y-3">
        {open.map(item => (
          <li key={item.number} className="rounded-lg border border-violet-200 p-3 dark:border-violet-900">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">#{item.number} <span className="font-mono text-sm">{item.groupPath}</span></p>
                <p className="text-xs text-slate-500">Submitted by {item.submittedByName} on {new Date(item.createdAt).toLocaleString()}{item.mergeable === false ? ' · GitHub reports it cannot merge cleanly yet' : ''}</p>
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline dark:text-blue-400">Review the changes on GitHub <ExternalLink aria-hidden="true" className="h-3 w-3" /></a>
              </div>
              {(canDecide || admin) && (
                <div className="flex gap-2">
                  <Button type="button" size="sm" disabled={busy !== null || !item.headSha} onClick={() => decide(item, 'merge')}>{busy === item.number ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}Approve and merge</Button>
                  <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => decide(item, 'reject')}><XCircle className="mr-2 h-4 w-4" />Reject</Button>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
      {recent.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-medium">Recent decisions</summary>
          <ul className="mt-2 space-y-1 text-slate-600 dark:text-slate-300">
            {recent.map(item => <li key={item.number}>#{item.number} <span className="font-mono text-xs">{item.groupPath}</span>: {statusLabel[item.status]}{item.decidedByName ? ` by ${item.decidedByName}` : ''} (submitted by {item.submittedByName})</li>)}
          </ul>
        </details>
      )}
    </section>
  )
}
