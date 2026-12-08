import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { NotificationStore } from './notifications'

const noStore = { 'Cache-Control': 'no-store' }
const readSchema = z.object({ ids: z.array(z.string().uuid()).max(100).optional() }).strict()

export function createNotificationHandlers(dependencies: {
  identity: () => Promise<{ id: string } | null>
  store: () => Pick<NotificationStore, 'list' | 'unreadCount' | 'markRead'>
  origin: () => string | undefined
}) {
  return {
    // The person's latest notifications and how many are unread. It is only ever about the signed-in person.
    async GET() {
      const user = await dependencies.identity()
      if (!user) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401, headers: noStore })
      const store = dependencies.store()
      return NextResponse.json({ unread: store.unreadCount(user.id), notifications: store.list(user.id, 20).map(item => ({ id: item.id, kind: item.kind, title: item.title, body: item.body, link: item.link, createdAt: item.createdAt, readAt: item.readAt })) }, { headers: noStore })
    },
    // Marks some, or all, of the person's notifications as read.
    async read(request: Request) {
      const user = await dependencies.identity()
      if (!user) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401, headers: noStore })
      if (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin()) return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403, headers: noStore })
      let body: unknown
      try { body = await request.json() } catch { body = {} }
      const parsed = readSchema.safeParse(body)
      if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400, headers: noStore })
      const store = dependencies.store()
      store.markRead(user.id, parsed.data.ids)
      return NextResponse.json({ unread: store.unreadCount(user.id) }, { headers: noStore })
    },
  }
}
