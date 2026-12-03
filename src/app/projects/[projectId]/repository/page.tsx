import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { getCurrentIdentity } from '@/lib/auth'
import { getProjectStore } from '@/lib/project-store'
import { RepositoryWorkspace } from './repository-workspace'

export const dynamic = 'force-dynamic'

export default async function ProjectRepositoryPage({ params }: { params: { projectId: string } }) {
  const user = await getCurrentIdentity()
  if (!user) redirect('/sign-in')
  if (!z.string().uuid().safeParse(params.projectId).success) notFound()
  const project = getProjectStore().access(user.id, params.projectId)
  if (!project) notFound()
  if (project.role !== 'admin') redirect(`/projects/${project.id}`)
  return <RepositoryWorkspace project={project} />
}
