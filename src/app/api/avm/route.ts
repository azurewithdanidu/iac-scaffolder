import { getCurrentIdentity } from '@/lib/auth'
import { createAvmHandler } from '@/lib/avm/api'
import { getAvmCatalog } from '@/lib/avm/catalog'

export const dynamic = 'force-dynamic'
export const GET = createAvmHandler({ identity: getCurrentIdentity, catalog: getAvmCatalog })
