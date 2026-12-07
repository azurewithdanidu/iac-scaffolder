import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { getCurrentIdentity } from '@/lib/auth'
import { getProjectStore } from '@/lib/project-store'
import { ProjectWorkspace } from './project-workspace'

export const dynamic = 'force-dynamic'

export default async function ProjectPage({ params }: { params: { projectId: string } }) {
  const user = await getCurrentIdentity()
  if (!user) redirect('/sign-in')
  if (!z.string().uuid().safeParse(params.projectId).success) notFound()
  const store = getProjectStore()
  const project = store.access(user.id, params.projectId)
  // The landing zone has its own pages; an invitation to it still lands here first.
  if (!project && store.landingZone(user.id, params.projectId)) redirect(`/landing-zones/${params.projectId}`)
  if (!project) notFound()
  return <ProjectWorkspace project={project} />
}
