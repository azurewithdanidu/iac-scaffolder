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
  const project = getProjectStore().access(user.id, params.projectId)
  if (!project) notFound()
  return <ProjectWorkspace project={project} />
}
