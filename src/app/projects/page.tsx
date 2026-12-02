import { redirect } from 'next/navigation'
import { getCurrentIdentity } from '@/lib/auth'
import { ProjectsWorkspace } from './projects-workspace'

export const dynamic = 'force-dynamic'

export default async function ProjectsPage() {
  const user = await getCurrentIdentity()
  if (!user) redirect('/sign-in')
  return <ProjectsWorkspace />
}
