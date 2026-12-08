import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { getCurrentIdentity } from '@/lib/auth'
import { PipelineDetail } from './pipeline-detail'

export const dynamic = 'force-dynamic'

export default async function PipelinePage({ params }: { params: { id: string } }) {
  if (!await getCurrentIdentity()) redirect('/sign-in')
  if (!z.string().uuid().safeParse(params.id).success) notFound()
  return <PipelineDetail id={params.id} />
}
