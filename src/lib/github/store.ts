import type Database from 'better-sqlite3'
import { decode, encode } from 'next-auth/jwt'
import { z } from 'zod'
import { databasePath, openDatabase } from '../database'
import { getProjectStore } from '../project-store'

export interface GitHubRepository {
  id: number
  installationId: number
  fullName: string
  private: boolean
}

interface StoredConnection {
  githubId: number
  login: string
  encryptedToken: string
  expiresAt: number
}

const tokenSchema = z.object({ userId: z.string(), accessToken: z.string().min(1) })

export class GitHubStore {
  private readonly db: Database.Database

  constructor(filePath: string) {
    this.db = openDatabase(filePath)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS github_connections (
        user_id TEXT PRIMARY KEY, github_id INTEGER NOT NULL, login TEXT NOT NULL,
        encrypted_token TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS github_project_links (
        project_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, github_id INTEGER NOT NULL,
        installation_id INTEGER NOT NULL, repository_id INTEGER NOT NULL,
        full_name TEXT NOT NULL, is_private INTEGER NOT NULL
      );
    `)
  }

  async saveConnection(userId: string, identity: { id: number; login: string }, accessToken: string, expiresIn: number, secret: string) {
    const expiresAt = Math.floor(Date.now() / 1000) + expiresIn
    const encryptedToken = await encode({ secret, maxAge: expiresIn, token: { userId, accessToken } })
    this.db.prepare(`
      INSERT INTO github_connections (user_id, github_id, login, encrypted_token, expires_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET github_id = excluded.github_id, login = excluded.login,
        encrypted_token = excluded.encrypted_token, expires_at = excluded.expires_at
    `).run(userId, identity.id, identity.login, encryptedToken, expiresAt)
  }

  async getConnection(userId: string, secret: string) {
    const connection = this.db.prepare(`
      SELECT github_id AS githubId, login, encrypted_token AS encryptedToken, expires_at AS expiresAt
      FROM github_connections WHERE user_id = ?
    `).get(userId) as StoredConnection | undefined
    if (!connection) return null
    if (connection.expiresAt <= Math.floor(Date.now() / 1000)) return { ...connection, accessToken: null }
    const decoded = await decode({ secret, token: connection.encryptedToken })
    const token = tokenSchema.parse(decoded)
    if (token.userId !== userId) throw new Error('GitHub connection belongs to another user')
    return { ...connection, accessToken: token.accessToken }
  }

  disconnect(userId: string) {
    this.db.prepare('DELETE FROM github_connections WHERE user_id = ?').run(userId)
  }

  projectExists(userId: string, projectId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM projects WHERE user_id = ? AND id = ?').get(userId, projectId)
  }

  getLink(userId: string, projectId: string) {
    const row = this.db.prepare(`
      SELECT github_id AS githubId, installation_id AS installationId, repository_id AS id,
        full_name AS fullName, is_private AS isPrivate
      FROM github_project_links WHERE user_id = ? AND project_id = ?
    `).get(userId, projectId) as { githubId: number; installationId: number; id: number; fullName: string; isPrivate: number } | undefined
    return row ? { githubId: row.githubId, installationId: row.installationId, id: row.id, fullName: row.fullName, private: !!row.isPrivate } : null
  }

  link(userId: string, projectId: string, githubId: number, repository: GitHubRepository): boolean {
    const result = this.db.prepare(`
      INSERT INTO github_project_links (project_id, user_id, github_id, installation_id, repository_id, full_name, is_private)
      SELECT id, user_id, ?, ?, ?, ?, ? FROM projects WHERE id = ? AND user_id = ?
      ON CONFLICT(project_id) DO UPDATE SET github_id = excluded.github_id, installation_id = excluded.installation_id,
        repository_id = excluded.repository_id, full_name = excluded.full_name, is_private = excluded.is_private
    `).run(githubId, repository.installationId, repository.id, repository.fullName, Number(repository.private), projectId, userId)
    return result.changes === 1
  }

  close() {
    this.db.close()
  }
}

let store: GitHubStore | undefined
export function getGitHubStore(): GitHubStore {
  if (!store) {
    getProjectStore()
    store = new GitHubStore(databasePath())
  }
  return store
}
