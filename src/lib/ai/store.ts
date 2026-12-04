import type Database from 'better-sqlite3'
import { databasePath, openDatabase } from '../database'

export type AiProvider = 'claude' | 'copilot'
export interface AiConsent { provider: AiProvider; includeCustomCode: boolean; grantedAt: string }

export interface ClaudeConnection {
  secretName: string
  defaultModel: string | null
}

export class AiStore {
  private readonly db: Database.Database

  constructor(filePath: string) {
    this.db = openDatabase(filePath)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_connections (
        user_id TEXT NOT NULL, provider TEXT NOT NULL, secret_name TEXT NOT NULL,
        default_model TEXT, PRIMARY KEY (user_id, provider)
      );
      CREATE TABLE IF NOT EXISTS copilot_connections (
        user_id TEXT PRIMARY KEY, github_id INTEGER NOT NULL, default_model TEXT
      );
      CREATE TABLE IF NOT EXISTS ai_project_consents (
        user_id TEXT NOT NULL, project_id TEXT NOT NULL, provider TEXT NOT NULL,
        include_custom_code INTEGER NOT NULL, granted_at TEXT NOT NULL,
        PRIMARY KEY (user_id, project_id, provider)
      );
    `)
  }

  get(userId: string): ClaudeConnection | null {
    return (this.db.prepare(`
      SELECT secret_name AS secretName, default_model AS defaultModel
      FROM ai_connections WHERE user_id = ? AND provider = 'claude'
    `).get(userId) as ClaudeConnection | undefined) ?? null
  }

  create(userId: string, secretName: string) {
    this.db.prepare("INSERT INTO ai_connections (user_id, provider, secret_name) VALUES (?, 'claude', ?)")
      .run(userId, secretName)
  }

  setDefault(userId: string, secretName: string, model: string) {
    return this.db.prepare("UPDATE ai_connections SET default_model = ? WHERE user_id = ? AND provider = 'claude' AND secret_name = ?")
      .run(model, userId, secretName).changes === 1
  }

  remove(userId: string, secretName: string) {
    return this.db.prepare("DELETE FROM ai_connections WHERE user_id = ? AND provider = 'claude' AND secret_name = ?")
      .run(userId, secretName).changes === 1
  }

  getCopilot(userId: string): { githubId: number; defaultModel: string | null } | null {
    return (this.db.prepare('SELECT github_id AS githubId, default_model AS defaultModel FROM copilot_connections WHERE user_id = ?')
      .get(userId) as { githubId: number; defaultModel: string | null } | undefined) ?? null
  }

  connectCopilot(userId: string, githubId: number) {
    this.db.prepare(`
      INSERT INTO copilot_connections (user_id, github_id) VALUES (?, ?)
      ON CONFLICT(user_id) DO UPDATE SET github_id = excluded.github_id, default_model = NULL
    `).run(userId, githubId)
  }

  setCopilotDefault(userId: string, githubId: number, model: string) {
    return this.db.prepare('UPDATE copilot_connections SET default_model = ? WHERE user_id = ? AND github_id = ?')
      .run(model, userId, githubId).changes === 1
  }

  disconnectCopilot(userId: string) {
    this.db.prepare('DELETE FROM copilot_connections WHERE user_id = ?').run(userId)
  }

  grantConsent(userId: string, projectId: string, provider: AiProvider, includeCustomCode: boolean) {
    this.db.prepare(`
      INSERT INTO ai_project_consents (user_id, project_id, provider, include_custom_code, granted_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, project_id, provider) DO UPDATE SET include_custom_code = excluded.include_custom_code, granted_at = excluded.granted_at
    `).run(userId, projectId, provider, includeCustomCode ? 1 : 0, new Date().toISOString())
  }

  getConsents(userId: string, projectId: string): AiConsent[] {
    return (this.db.prepare(`
      SELECT provider, include_custom_code AS includeCustomCode, granted_at AS grantedAt
      FROM ai_project_consents WHERE user_id = ? AND project_id = ? ORDER BY provider
    `).all(userId, projectId) as Array<{ provider: AiProvider; includeCustomCode: number; grantedAt: string }>)
      .map(row => ({ ...row, includeCustomCode: row.includeCustomCode === 1 }))
  }

  revokeConsent(userId: string, projectId: string, provider: AiProvider) {
    this.db.prepare('DELETE FROM ai_project_consents WHERE user_id = ? AND project_id = ? AND provider = ?').run(userId, projectId, provider)
  }

  close() { this.db.close() }
}

let store: AiStore | undefined
export function getAiStore() {
  if (!store) store = new AiStore(databasePath())
  return store
}
