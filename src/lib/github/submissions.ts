import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { GitHubClient } from './client'
import type { GitHubStore } from './store'

// What an admin sends to approve or reject a pull request that was opened through CloudBlueprint.
export const pullDecisionSchema = z.object({
  projectId: z.string().uuid(),
  number: z.number().int().positive().safe(),
  action: z.enum(['merge', 'reject']),
  headSha: z.string().regex(/^[a-f0-9]{40}$/i).optional(),
}).strict()

// The repository a project's pull requests live in, however the project found it: its own link, or the organization's landing zone link.
export interface SubmissionContext {
  client: GitHubClient
  repository: { fullName: string }
  role: 'admin' | 'developer'
}

// What happens around a pull request that was opened through CloudBlueprint, so people can be told about it.
export interface SubmissionEvents {
  submitted(info: { projectId: string; number: number; groupPath: string; userId: string; userName: string }): void
  decided(info: { projectId: string; number: number; groupPath: string; status: 'merged' | 'rejected'; submittedBy: string; decidedByName: string; decidedBy: string }): void
}

const noCache = { 'Cache-Control': 'no-store' }

export async function decideSubmission(
  store: GitHubStore, context: SubmissionContext, user: { id: string; name?: string | null }, decision: z.infer<typeof pullDecisionSchema>, events?: SubmissionEvents,
): Promise<NextResponse> {
  const { projectId, number, action, headSha } = decision
  const submission = store.getSubmission(projectId, number)
  if (!submission) return NextResponse.json({ error: 'This pull request was not submitted through CloudBlueprint.' }, { status: 404 })
  if (submission.status !== 'open') return NextResponse.json({ error: 'This pull request has already been decided.' }, { status: 409 })
  const pull = await context.client.getPull(context.repository.fullName, number)
  if (!pull) return NextResponse.json({ error: 'The pull request no longer exists on GitHub.' }, { status: 404 })
  if (pull.state !== 'open' || pull.head.ref !== submission.branch) {
    store.decideSubmission(projectId, number, pull.merged ? 'merged' : 'closed', user.id, 'GitHub')
    return NextResponse.json({ error: 'This pull request was already closed on GitHub. Reload to see its status.' }, { status: 409 })
  }
  const name = user.name || 'Project admin'
  if (action === 'merge') {
    if (!headSha || headSha.toLowerCase() !== pull.head.sha.toLowerCase()) {
      return NextResponse.json({ error: 'The pull request changed after you reviewed it. Reload and review it again.' }, { status: 409 })
    }
    await context.client.mergePull(context.repository.fullName, number, pull.head.sha)
    store.decideSubmission(projectId, number, 'merged', user.id, name)
  } else {
    await context.client.closePull(context.repository.fullName, number)
    store.decideSubmission(projectId, number, 'rejected', user.id, name)
  }
  await context.client.deleteBranch(context.repository.fullName, submission.branch).catch(() => false)
  events?.decided({ projectId, number, groupPath: submission.groupPath, status: action === 'merge' ? 'merged' : 'rejected', submittedBy: submission.submittedBy, decidedByName: name, decidedBy: user.id })
  return NextResponse.json({ status: action === 'merge' ? 'merged' : 'rejected' }, { headers: noCache })
}

export async function submissionList(store: GitHubStore, context: SubmissionContext, projectId: string, userId: string) {
  const submissions = await Promise.all(store.listSubmissions(projectId).map(async submission => {
    const base = { ...submission, url: `https://github.com/${context.repository.fullName}/pull/${submission.number}`, headSha: null as string | null, title: null as string | null, mergeable: null as boolean | null }
    if (submission.status !== 'open') return base
    const pull = await context.client.getPull(context.repository.fullName, submission.number)
    if (!pull || pull.state === 'closed') {
      store.decideSubmission(projectId, submission.number, pull?.merged ? 'merged' : 'closed', userId, 'GitHub')
      return { ...base, status: (pull?.merged ? 'merged' : 'closed') as typeof submission.status, decidedByName: 'GitHub' }
    }
    return { ...base, url: pull.html_url, headSha: pull.head.sha, title: pull.title, mergeable: pull.mergeable_state === 'clean' || pull.mergeable_state === 'unstable' || pull.mergeable_state === 'has_hooks' }
  }))
  return { canDecide: context.role === 'admin', repository: context.repository.fullName, submissions }
}
