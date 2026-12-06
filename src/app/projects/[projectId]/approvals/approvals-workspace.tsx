'use client'

import { useState } from 'react'
import type { AccessibleProject } from '@/lib/project-store'
import { AppShell } from '@/components/app-shell'
import { PullRequests } from '../pull-requests'

export function ApprovalsWorkspace({ project }: { project: AccessibleProject }) {
  const [refreshKey, setRefreshKey] = useState(0)
  return (
    <AppShell project={project}>
      <main className="w-full px-6 py-8 lg:px-8">
        <h1 className="text-3xl font-semibold tracking-tight">Approvals</h1>
        <p className="mt-2 text-slate-600 dark:text-slate-300">Review changes proposed to {project.name}. Approving merges the pull request into the default branch. It does not deploy anything.</p>
        <PullRequests projectId={project.id} refreshKey={refreshKey} canDecide showEmpty onMerged={() => setRefreshKey(value => value + 1)} />
      </main>
    </AppShell>
  )
}
