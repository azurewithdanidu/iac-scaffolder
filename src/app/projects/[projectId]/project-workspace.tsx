'use client'

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { Cog, GitBranch, Github, Settings2 } from 'lucide-react'
import type { AccessibleProject } from '@/lib/project-store'
import { IacGroups, type LinkedRepositorySummary } from './iac-groups'
import { ProjectHeader } from './project-header'
import { PullRequests } from './pull-requests'

export function ProjectWorkspace({ project }: { project: AccessibleProject }) {
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [repository, setRepository] = useState<LinkedRepositorySummary | null>(null)
  const [prKey, setPrKey] = useState(0)
  const [groupsKey, setGroupsKey] = useState(0)
  const canLeave = useCallback(() => !hasUnsavedChanges || window.confirm('Discard unsaved IaC changes?'), [hasUnsavedChanges])
  const guard = (event: React.MouseEvent) => { if (!canLeave()) event.preventDefault() }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-50">
      <ProjectHeader canLeave={canLeave} />
      <main className="mx-auto max-w-7xl px-6 py-10">
        <Link href="/projects" onClick={guard} className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-400">Back to projects</Link>
        <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm text-slate-500 dark:text-slate-400">{project.organizationName}</p>
            <h1 className="text-3xl font-semibold tracking-tight">{project.name} <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 align-middle text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">{project.role === 'admin' ? 'Admin' : 'Developer'}</span></h1>
            <p className="mt-2 text-slate-600 dark:text-slate-300">{project.description || 'No description added.'}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {repository && (
              <a href={`https://github.com/${repository.fullName}`} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm hover:border-blue-400 dark:border-slate-700 dark:bg-slate-900">
                <Github aria-hidden="true" className="h-4 w-4" /><span className="font-medium">{repository.fullName}</span>
                <span className="flex items-center gap-1 text-xs text-slate-500"><GitBranch aria-hidden="true" className="h-3 w-3" />{repository.branch}</span>
              </a>
            )}
            {project.role === 'admin' && <Link href={`/projects/${project.id}/repository`} onClick={guard}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800">
              <Settings2 aria-hidden="true" className="h-4 w-4" /> Repository
            </Link>}
            <Link href={`/projects/${project.id}/settings`} onClick={guard}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800">
              <Cog aria-hidden="true" className="h-4 w-4" /> Settings
            </Link>
          </div>
        </div>
        <PullRequests projectId={project.id} refreshKey={prKey} canDecide={project.role === 'admin'} onMerged={() => { setPrKey(value => value + 1); setGroupsKey(value => value + 1) }} />
        <IacGroups key={groupsKey} projectId={project.id} role={project.role} onDirtyChange={setHasUnsavedChanges} onRepositoryChange={setRepository} onSubmitted={() => setPrKey(value => value + 1)} />
      </main>
    </div>
  )
}
