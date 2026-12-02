'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { signOut } from 'next-auth/react'
import { Boxes } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ThemeToggle } from '@/components/theme-toggle'
import type { Project } from '@/lib/project-store'
import { GitHubPanel, githubAuthorizationMessage } from '../github-panel'
import { IacGroups } from './iac-groups'

export function ProjectWorkspace({ project }: { project: Project }) {
  const [githubMessage, setGithubMessage] = useState('')
  const [repositoryRevision, setRepositoryRevision] = useState(0)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)

  useEffect(() => {
    const url = new URL(window.location.href)
    const result = url.searchParams.get('github')
    if (result) {
      setGithubMessage(githubAuthorizationMessage(result))
      url.searchParams.delete('github')
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [])

  function connectionChanged() {
    setGithubMessage('')
    setRepositoryRevision(value => value + 1)
  }

  function canChangeRepository() {
    return !hasUnsavedChanges || window.confirm('Discard unsaved IaC changes?')
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-50">
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <Link href="/projects" onClick={event => { if (!canChangeRepository()) event.preventDefault() }} className="flex items-center gap-2 font-semibold">
            <Boxes aria-hidden="true" className="h-6 w-6 text-blue-600 dark:text-blue-400" /> CloudBlueprint
          </Link>
          <div className="flex items-center gap-3">
            <Link href="/profile" onClick={event => { if (!canChangeRepository()) event.preventDefault() }} className="text-sm font-medium text-slate-600 hover:text-blue-600 dark:text-slate-300">Profile</Link>
            <ThemeToggle />
            <Button variant="outline" size="sm" onClick={() => { if (canChangeRepository()) signOut({ callbackUrl: '/' }) }}>Sign out</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-10">
        <Link href="/projects" onClick={event => { if (!canChangeRepository()) event.preventDefault() }} className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-400">Back to projects</Link>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">{project.name}</h1>
        <p className="mt-2 text-slate-600 dark:text-slate-300">{project.description || 'No description added.'}</p>
        {githubMessage && <p role="status" className="mt-5 text-sm text-slate-700 dark:text-slate-300">{githubMessage}</p>}
        <section aria-label="Repository" className="mt-8 rounded-xl border border-slate-200 bg-white px-6 pb-6 dark:border-slate-800 dark:bg-slate-900">
          <GitHubPanel projectId={project.id} onConnectionChange={connectionChanged} canChangeRepository={canChangeRepository} />
        </section>
        <IacGroups projectId={project.id} repositoryRevision={repositoryRevision} onDirtyChange={setHasUnsavedChanges} />
      </main>
    </div>
  )
}
