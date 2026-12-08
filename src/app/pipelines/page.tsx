import { redirect } from 'next/navigation'
import { getCurrentIdentity } from '@/lib/auth'
import { PipelinesWorkspace } from './pipelines-workspace'

export const dynamic = 'force-dynamic'

export default async function PipelinesPage() {
  if (!await getCurrentIdentity()) redirect('/sign-in')
  return <PipelinesWorkspace />
}
