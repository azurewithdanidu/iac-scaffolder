import { redirect } from 'next/navigation'
import { getCurrentIdentity } from '@/lib/auth'
import { PipelineWizard } from './pipeline-wizard'

export const dynamic = 'force-dynamic'

export default async function NewPipelinePage() {
  if (!await getCurrentIdentity()) redirect('/sign-in')
  return <PipelineWizard />
}
