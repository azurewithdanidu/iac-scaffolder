'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import type { Project } from '@/lib/project-store'
import { GitHubPanel, githubAuthorizationMessage } from '../../github-panel'
import { ProjectHeader } from '../project-header'

export function RepositoryWorkspace({ project }: { project: Project }) {
  const [message, setMessage] = useState('')

  useEffect(() => {
    const url = new URL(window.location.href)
    const result = url.searchParams.get('github')
    if (result) {
      setMessage(githubAuthorizationMessage(result))
      url.searchParams.delete('github')
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [])

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-50">
      <ProjectHeader />
      <main className="mx-auto max-w-3xl px-6 py-10">
        <Link href={`/projects/${project.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline dark:text-blue-400">
          <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back to {project.name}
        </Link>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">Repository</h1>
        <p className="mt-2 text-slate-600 dark:text-slate-300">Connect GitHub and choose the repository where this project’s IaC groups are stored. Saved changes are proposed to it as pull requests.</p>
        {message && <p role="status" className="mt-5 rounded-lg bg-blue-50 p-3 text-sm text-blue-900 dark:bg-blue-950 dark:text-blue-100">{message}</p>}
        <section aria-label="GitHub repository" className="mt-6 rounded-xl border border-slate-200 bg-white px-6 pb-6 dark:border-slate-800 dark:bg-slate-900">
          <GitHubPanel projectId={project.id} onConnectionChange={() => setMessage('')} />
        </section>
        <Link href={`/projects/${project.id}`} className="mt-6 inline-flex h-10 items-center rounded-md bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700">Go to IaC groups</Link>
      </main>
    </div>
  )
}
