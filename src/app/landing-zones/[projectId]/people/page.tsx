import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { getCurrentIdentity } from '@/lib/auth'
import { getProjectStore } from '@/lib/project-store'
import { LandingZonePeople } from './landing-zone-people'

export const dynamic = 'force-dynamic'

export default async function LandingZonePeoplePage({ params }: { params: { projectId: string } }) {
  const user = await getCurrentIdentity()
  if (!user) redirect('/sign-in')
  if (!z.string().uuid().safeParse(params.projectId).success) notFound()
  const project = getProjectStore().landingZone(user.id, params.projectId)
  if (!project) notFound()
  if (project.role !== 'admin') redirect(`/landing-zones/${project.id}`)
  return <LandingZonePeople project={project} />
}
