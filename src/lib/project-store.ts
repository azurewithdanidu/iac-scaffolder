import type Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { databasePath, openDatabase } from './database'

export interface Project {
  id: string
  name: string
  description: string
  createdAt: string
}

export class ProjectStore {
  private readonly db: Database.Database

  constructor(filePath: string) {
    this.db = openDatabase(filePath)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS projects_user_id ON projects(user_id);
    `)
  }

  list(userId: string): Project[] {
    return this.db.prepare(`
      SELECT id, name, description, created_at AS createdAt
      FROM projects WHERE user_id = ? ORDER BY created_at DESC, id
    `).all(userId) as Project[]
  }

  get(userId: string, projectId: string): Project | undefined {
    return this.db.prepare(`
      SELECT id, name, description, created_at AS createdAt
      FROM projects WHERE user_id = ? AND id = ?
    `).get(userId, projectId) as Project | undefined
  }

  create(userId: string, input: { name: string; description: string }): Project {
    const project = { id: randomUUID(), ...input, createdAt: new Date().toISOString() }
    this.db.prepare('INSERT INTO projects (id, user_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(project.id, userId, project.name, project.description, project.createdAt)
    return project
  }

  close() {
    this.db.close()
  }
}

let store: ProjectStore | undefined

export function getProjectStore(): ProjectStore {
  if (!store) store = new ProjectStore(databasePath())
  return store
}
