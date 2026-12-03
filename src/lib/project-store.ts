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

  update(userId: string, projectId: string, input: { name: string; description: string }): Project | undefined {
    const result = this.db.prepare('UPDATE projects SET name = ?, description = ? WHERE user_id = ? AND id = ?')
      .run(input.name, input.description, userId, projectId)
    return result.changes === 1 ? this.get(userId, projectId) : undefined
  }

  // Removes the project and the repository link and AI sharing consents that belong to it. Repository contents are never touched.
  delete(userId: string, projectId: string): boolean {
    const tables = new Set((this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(row => row.name))
    return this.db.transaction(() => {
      if (!this.get(userId, projectId)) return false
      if (tables.has('github_project_links')) this.db.prepare('DELETE FROM github_project_links WHERE user_id = ? AND project_id = ?').run(userId, projectId)
      if (tables.has('ai_project_consents')) this.db.prepare('DELETE FROM ai_project_consents WHERE user_id = ? AND project_id = ?').run(userId, projectId)
      return this.db.prepare('DELETE FROM projects WHERE user_id = ? AND id = ?').run(userId, projectId).changes === 1
    })()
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
