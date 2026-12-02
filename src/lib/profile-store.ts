import type Database from 'better-sqlite3'
import { databasePath, openDatabase } from './database'

export interface UserProfile {
  displayName: string
  preferredRegion: string
}

export class ProfileStore {
  private readonly db: Database.Database

  constructor(filePath: string) {
    this.db = openDatabase(filePath)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS profiles (
        user_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        preferred_region TEXT NOT NULL
      )
    `)
  }

  getOrCreate(userId: string, defaultName: string): UserProfile {
    this.db.prepare('INSERT OR IGNORE INTO profiles (user_id, display_name, preferred_region) VALUES (?, ?, ?)')
      .run(userId, defaultName, '')
    return this.db.prepare('SELECT display_name AS displayName, preferred_region AS preferredRegion FROM profiles WHERE user_id = ?')
      .get(userId) as UserProfile
  }

  update(userId: string, profile: UserProfile): UserProfile {
    this.db.prepare(`
      INSERT INTO profiles (user_id, display_name, preferred_region) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET display_name = excluded.display_name, preferred_region = excluded.preferred_region
    `).run(userId, profile.displayName, profile.preferredRegion)
    return profile
  }

  close() {
    this.db.close()
  }
}

let store: ProfileStore | undefined

export function getProfileStore(): ProfileStore {
  if (!store) store = new ProfileStore(databasePath())
  return store
}
