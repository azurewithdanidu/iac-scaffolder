import type Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { databasePath, openDatabase } from './database'

export interface Notification {
  id: string
  userId: string
  kind: string
  title: string
  body: string
  // A path in the app that the notification opens.
  link: string
  createdAt: string
  readAt: string | null
}
export type NewNotification = Pick<Notification, 'kind' | 'title' | 'body' | 'link'>

const keepDays = 30
const keepPerPerson = 200

// What the bell in the top bar shows. In the app only: there is no email.
export class NotificationStore {
  private readonly db: Database.Database

  constructor(filePath: string) {
    this.db = openDatabase(filePath)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, link TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT
      );
      CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, created_at);
    `)
  }

  // Tells each person once, and never the person who did the thing.
  notify(userIds: string[], notification: NewNotification, exceptUserId?: string): number {
    const recipients = Array.from(new Set(userIds)).filter(id => id && id !== exceptUserId)
    const now = new Date().toISOString()
    this.db.transaction(() => {
      for (const userId of recipients) {
        this.db.prepare('INSERT INTO notifications (id, user_id, kind, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(randomUUID(), userId, notification.kind, notification.title.slice(0, 200), notification.body.slice(0, 500), notification.link.slice(0, 300), now)
        this.prune(userId)
      }
    })()
    return recipients.length
  }

  private prune(userId: string) {
    this.db.prepare('DELETE FROM notifications WHERE user_id = ? AND created_at < ?').run(userId, new Date(Date.now() - keepDays * 86_400_000).toISOString())
    this.db.prepare('DELETE FROM notifications WHERE user_id = ? AND id NOT IN (SELECT id FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)').run(userId, userId, keepPerPerson)
  }

  list(userId: string, limit = 20): Notification[] {
    return (this.db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(userId, limit) as Array<Record<string, string | null>>)
      .map(row => ({ id: row.id as string, userId: row.user_id as string, kind: row.kind as string, title: row.title as string, body: row.body as string, link: row.link as string, createdAt: row.created_at as string, readAt: row.read_at }))
  }

  unreadCount(userId: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND read_at IS NULL').get(userId) as { count: number }).count
  }

  // Marks the given notifications read, or every one of the person's when no ids are given. Only the person's own are touched.
  markRead(userId: string, ids?: string[]): number {
    const now = new Date().toISOString()
    if (!ids) return this.db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now, userId).changes
    return this.db.transaction(() => ids.reduce((total, id) => total + this.db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND id = ? AND read_at IS NULL').run(now, userId, id).changes, 0))()
  }

  close() {
    this.db.close()
  }
}

let store: NotificationStore | undefined
export function getNotificationStore(): NotificationStore {
  if (!store) store = new NotificationStore(databasePath())
  return store
}
