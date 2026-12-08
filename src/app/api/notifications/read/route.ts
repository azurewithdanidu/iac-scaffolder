import { notificationHandlers } from '@/lib/notifications-handlers'

export const dynamic = 'force-dynamic'

export const POST = (request: Request) => notificationHandlers.read(request)
