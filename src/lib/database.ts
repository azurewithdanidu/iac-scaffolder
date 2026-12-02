import Database from 'better-sqlite3'
import { mkdirSync } from 'fs'
import { dirname, resolve } from 'path'

export function openDatabase(filePath: string): Database.Database {
  if (filePath !== ':memory:') mkdirSync(dirname(resolve(filePath)), { recursive: true, mode: 0o700 })
  const db = new Database(filePath)
  db.pragma('busy_timeout = 5000')
  return db
}

export function databasePath(): string {
  return process.env.PROFILE_DB_PATH || resolve(process.cwd(), 'data/profiles.sqlite')
}
