import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { getCurrentIdentity } from '@/lib/auth'
import { PipelinesWorkspace } from '../../pipelines-workspace'

export const dynamic = 'force-dynamic'

export default async function RequestPage({ params }: { params: { id: string } }) {
  if (!await getCurrentIdentity()) redirect('/sign-in')
  if (!z.string().uuid().safeParse(params.id).success) notFound()
  return <PipelinesWorkspace />
}
