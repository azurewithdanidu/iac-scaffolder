import { redirect } from 'next/navigation'
import { getCurrentIdentity } from '@/lib/auth'
import { JoinWorkspace } from './join-workspace'

export const dynamic = 'force-dynamic'

export default async function JoinPage({ params }: { params: { token: string } }) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(params.token)) redirect('/projects')
  const user = await getCurrentIdentity()
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(`/join/${params.token}`)}`)
  return <JoinWorkspace token={params.token} />
}
