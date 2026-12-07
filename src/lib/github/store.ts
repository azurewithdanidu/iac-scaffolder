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

export interface LandingZoneLink {
  organizationId: string
  userId: string
  githubId: number
  installationId: number
  id: number
  fullName: string
  private: boolean
}

export interface Submission {
  number: number
  branch: string
  groupPath: string
  submittedBy: string
  submittedByName: string
  createdAt: string
  status: 'open' | 'merged' | 'rejected' | 'closed'
  decidedByName: string | null
  decidedAt: string | null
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
      CREATE TABLE IF NOT EXISTS organization_landing_zones (
        organization_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, github_id INTEGER NOT NULL,
        installation_id INTEGER NOT NULL, repository_id INTEGER NOT NULL,
        full_name TEXT NOT NULL, is_private INTEGER NOT NULL, linked_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS project_submissions (
        project_id TEXT NOT NULL, pr_number INTEGER NOT NULL, branch TEXT NOT NULL, group_path TEXT NOT NULL,
        submitted_by TEXT NOT NULL, submitted_by_name TEXT NOT NULL, created_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open', decided_by TEXT, decided_by_name TEXT, decided_at TEXT,
        PRIMARY KEY (project_id, pr_number)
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
    return this.projectRole(userId, projectId) !== null
  }

  projectRole(userId: string, projectId: string): 'admin' | 'developer' | null {
    if (this.db.prepare('SELECT 1 FROM projects WHERE user_id = ? AND id = ?').get(userId, projectId)) return 'admin'
    try {
      const orgRole = this.db.prepare(`
        SELECT m.role FROM projects p JOIN organization_members m ON m.organization_id = p.org_id AND m.user_id = ? WHERE p.id = ?
      `).get(userId, projectId) as { role: string } | undefined
      if (orgRole && (orgRole.role === 'owner' || orgRole.role === 'admin')) return 'admin'
    } catch {
      // Organization tables are created by the project store.
    }
    const member = this.db.prepare('SELECT role FROM project_members WHERE user_id = ? AND project_id = ?').get(userId, projectId) as { role: 'admin' | 'developer' } | undefined
    return member?.role ?? null
  }

  // One organization uses one GitHub installation; the first linked repository fixes it.
  organizationInstallation(projectId: string): number | null {
    try {
      const row = this.db.prepare('SELECT o.github_installation_id AS id FROM projects p JOIN organizations o ON o.id = p.org_id WHERE p.id = ?').get(projectId) as { id: number | null } | undefined
      return row?.id ?? null
    } catch {
      return null
    }
  }

  bindOrganizationInstallation(projectId: string, installationId: number) {
    try {
      this.db.prepare('UPDATE organizations SET github_installation_id = ? WHERE github_installation_id IS NULL AND id = (SELECT org_id FROM projects WHERE id = ?)').run(installationId, projectId)
    } catch {
      // Organization tables are created by the project store.
    }
  }

  // The organization-level landing zone repository. It is separate from project links and uses the organization's installation.
  getLandingZoneLink(organizationId: string): LandingZoneLink | null {
    const row = this.db.prepare(`
      SELECT organization_id AS organizationId, user_id AS userId, github_id AS githubId, installation_id AS installationId,
        repository_id AS id, full_name AS fullName, is_private AS isPrivate
      FROM organization_landing_zones WHERE organization_id = ?
    `).get(organizationId) as (Omit<LandingZoneLink, 'private'> & { isPrivate: number }) | undefined
    return row ? { organizationId: row.organizationId, userId: row.userId, githubId: row.githubId, installationId: row.installationId, id: row.id, fullName: row.fullName, private: !!row.isPrivate } : null
  }

  linkLandingZone(organizationId: string, userId: string, githubId: number, repository: GitHubRepository) {
    this.db.prepare(`
      INSERT INTO organization_landing_zones (organization_id, user_id, github_id, installation_id, repository_id, full_name, is_private, linked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(organization_id) DO UPDATE SET user_id = excluded.user_id, github_id = excluded.github_id, installation_id = excluded.installation_id,
        repository_id = excluded.repository_id, full_name = excluded.full_name, is_private = excluded.is_private, linked_at = excluded.linked_at
    `).run(organizationId, userId, githubId, repository.installationId, repository.id, repository.fullName, Number(repository.private), new Date().toISOString())
  }

  // The landing zone project works on the organization's landing zone repository. Its project link is a copy of the organization link,
  // written here and by nobody else, so everything that works from a project's link (groups, pull requests) works unchanged.
  syncLandingZoneProject(organizationId: string, projectId: string) {
    const link = this.getLandingZoneLink(organizationId)
    if (!link) return
    this.db.prepare(`
      INSERT INTO github_project_links (project_id, user_id, github_id, installation_id, repository_id, full_name, is_private)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET user_id = excluded.user_id, github_id = excluded.github_id, installation_id = excluded.installation_id,
        repository_id = excluded.repository_id, full_name = excluded.full_name, is_private = excluded.is_private
    `).run(projectId, link.userId, link.githubId, link.installationId, link.id, link.fullName, Number(link.private))
  }

  isLandingZoneProject(projectId: string): boolean {
    try {
      return !!this.db.prepare("SELECT 1 FROM projects WHERE id = ? AND kind = 'landing-zone'").get(projectId)
    } catch {
      return false
    }
  }

  unlinkLandingZone(organizationId: string) {
    this.db.prepare('DELETE FROM organization_landing_zones WHERE organization_id = ?').run(organizationId)
  }

  openSubmissionCount(projectId: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS count FROM project_submissions WHERE project_id = ? AND status = 'open'").get(projectId) as { count: number }).count
  }

  // The installation an organization uses, read without a project. The landing zone reads it and, when none is set yet, fixes it like a first project link does.
  installationOfOrganization(organizationId: string): number | null {
    const row = this.db.prepare('SELECT github_installation_id AS id FROM organizations WHERE id = ?').get(organizationId) as { id: number | null } | undefined
    return row?.id ?? null
  }

  bindInstallationOfOrganization(organizationId: string, installationId: number) {
    this.db.prepare('UPDATE organizations SET github_installation_id = ? WHERE github_installation_id IS NULL AND id = ?').run(installationId, organizationId)
  }

  getProjectLink(projectId: string) {
    const row = this.db.prepare(`
      SELECT user_id AS userId, github_id AS githubId, installation_id AS installationId, repository_id AS id,
        full_name AS fullName, is_private AS isPrivate
      FROM github_project_links WHERE project_id = ?
    `).get(projectId) as { userId: string; githubId: number; installationId: number; id: number; fullName: string; isPrivate: number } | undefined
    return row ? { userId: row.userId, githubId: row.githubId, installationId: row.installationId, id: row.id, fullName: row.fullName, private: !!row.isPrivate } : null
  }

  recordSubmission(input: { projectId: string; prNumber: number; branch: string; groupPath: string; userId: string; userName: string }) {
    this.db.prepare(`
      INSERT OR REPLACE INTO project_submissions (project_id, pr_number, branch, group_path, submitted_by, submitted_by_name, created_at, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'open')
    `).run(input.projectId, input.prNumber, input.branch, input.groupPath, input.userId, input.userName, new Date().toISOString())
  }

  listSubmissions(projectId: string, limit = 20): Submission[] {
    return this.db.prepare(`
      SELECT pr_number AS number, branch, group_path AS groupPath, submitted_by AS submittedBy, submitted_by_name AS submittedByName,
        created_at AS createdAt, status, decided_by_name AS decidedByName, decided_at AS decidedAt
      FROM project_submissions WHERE project_id = ? ORDER BY created_at DESC LIMIT ?
    `).all(projectId, limit) as Submission[]
  }

  getSubmission(projectId: string, prNumber: number): Submission | undefined {
    return this.db.prepare(`
      SELECT pr_number AS number, branch, group_path AS groupPath, submitted_by AS submittedBy, submitted_by_name AS submittedByName,
        created_at AS createdAt, status, decided_by_name AS decidedByName, decided_at AS decidedAt
      FROM project_submissions WHERE project_id = ? AND pr_number = ?
    `).get(projectId, prNumber) as Submission | undefined
  }

  decideSubmission(projectId: string, prNumber: number, status: 'merged' | 'rejected' | 'closed', userId: string, userName: string): boolean {
    return this.db.prepare(`
      UPDATE project_submissions SET status = ?, decided_by = ?, decided_by_name = ?, decided_at = ?
      WHERE project_id = ? AND pr_number = ? AND status = 'open'
    `).run(status, userId, userName, new Date().toISOString(), projectId, prNumber).changes === 1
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
    if (this.projectRole(userId, projectId) !== 'admin') return false
    const result = this.db.prepare(`
      INSERT INTO github_project_links (project_id, user_id, github_id, installation_id, repository_id, full_name, is_private)
      SELECT id, ?, ?, ?, ?, ?, ? FROM projects WHERE id = ?
      ON CONFLICT(project_id) DO UPDATE SET github_id = excluded.github_id, installation_id = excluded.installation_id,
        repository_id = excluded.repository_id, full_name = excluded.full_name, is_private = excluded.is_private
    `).run(userId, githubId, repository.installationId, repository.id, repository.fullName, Number(repository.private), projectId)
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
