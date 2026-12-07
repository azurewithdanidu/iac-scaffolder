'use client'

import { AppShell } from '@/components/app-shell'
import { ProjectMembers } from '@/components/project-members'
import type { LandingZoneProject } from '@/lib/project-store'

// Who can use the landing zone. It is a project, so people are managed through the project member API like any project's.
// Organization owners and admins always have admin access and are not listed unless they were added.
export function LandingZonePeople({ project }: { project: LandingZoneProject }) {
  return (
    <AppShell landingZone={project}>
      <main className="max-w-4xl px-6 py-8 lg:px-8">
        <h1 className="text-3xl font-semibold tracking-tight">People</h1>
        <p className="mt-2 text-slate-600 dark:text-slate-300">Only the people listed here, and the organization owners and admins, can open the landing zone.</p>
        <ProjectMembers projectId={project.id} isAdmin noun="landing zone" leaveHref="/landing-zones"
          description="Developers propose parameter changes. Admins approve them and manage who has access." />
      </main>
    </AppShell>
  )
}
