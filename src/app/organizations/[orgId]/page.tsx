import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { getCurrentIdentity } from '@/lib/auth'
import { getProjectStore } from '@/lib/project-store'
import { OrganizationWorkspace } from './organization-workspace'

export const dynamic = 'force-dynamic'

export default async function OrganizationPage({ params }: { params: { orgId: string } }) {
  const user = await getCurrentIdentity()
  if (!user) redirect('/sign-in')
  if (!z.string().uuid().safeParse(params.orgId).success) notFound()
  const store = getProjectStore()
  const role = store.organizationRole(user.id, params.orgId)
  const organization = role ? store.organization(params.orgId) : undefined
  if (!role || !organization) notFound()
  return <OrganizationWorkspace organization={organization} role={role} />
}
