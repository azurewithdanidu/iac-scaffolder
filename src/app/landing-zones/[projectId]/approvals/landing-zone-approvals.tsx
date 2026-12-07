'use client'

import { useState } from 'react'
import { AppShell } from '@/components/app-shell'
import { PullRequests } from '@/app/projects/[projectId]/pull-requests'
import type { LandingZoneProject } from '@/lib/project-store'

export function LandingZoneApprovals({ project }: { project: LandingZoneProject }) {
  const [refreshKey, setRefreshKey] = useState(0)
  return (
    <AppShell landingZone={project}>
      <main className="w-full px-6 py-8 lg:px-8">
        <h1 className="text-3xl font-semibold tracking-tight">Approvals</h1>
        <p className="mt-2 text-slate-600 dark:text-slate-300">Review parameter changes proposed to {project.name}. Approving merges the pull request into the default branch. It does not deploy anything.</p>
        <PullRequests projectId={project.id} endpoint={`/api/landing-zones/${project.id}/pulls`} refreshKey={refreshKey} canDecide showEmpty onMerged={() => setRefreshKey(value => value + 1)} />
      </main>
    </AppShell>
  )
}
