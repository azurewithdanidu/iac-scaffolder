import type Database from 'better-sqlite3'
import { createHash, randomBytes, randomUUID } from 'crypto'
import { databasePath, openDatabase } from './database'

export interface Project {
  id: string
  name: string
  description: string
  createdAt: string
}

export type ProjectRole = 'admin' | 'developer'
export interface ProjectMember { userId: string; displayName: string; role: ProjectRole; owner: boolean; addedAt: string }
export interface AccessibleProject extends Project { role: ProjectRole; owner: boolean }

const inviteTtlMs = 72 * 60 * 60 * 1000
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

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
      CREATE TABLE IF NOT EXISTS project_members (
        project_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'developer')),
        display_name TEXT NOT NULL, added_at TEXT NOT NULL, PRIMARY KEY (project_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS project_members_user_id ON project_members(user_id);
      CREATE TABLE IF NOT EXISTS project_invites (
        token_hash TEXT PRIMARY KEY, project_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'developer')),
        created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, accepted_by TEXT, accepted_at TEXT
      );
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

  role(userId: string, projectId: string): ProjectRole | null {
    if (this.db.prepare('SELECT 1 FROM projects WHERE id = ? AND user_id = ?').get(projectId, userId)) return 'admin'
    const member = this.db.prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?').get(projectId, userId) as { role: ProjectRole } | undefined
    return member?.role ?? null
  }

  access(userId: string, projectId: string): AccessibleProject | undefined {
    const project = this.db.prepare('SELECT id, name, description, created_at AS createdAt, user_id AS ownerId FROM projects WHERE id = ?').get(projectId) as (Project & { ownerId: string }) | undefined
    const role = project ? this.role(userId, projectId) : null
    if (!project || !role) return undefined
    return { id: project.id, name: project.name, description: project.description, createdAt: project.createdAt, role, owner: project.ownerId === userId }
  }

  listAccessible(userId: string): AccessibleProject[] {
    const rows = this.db.prepare(`
      SELECT p.id, p.name, p.description, p.created_at AS createdAt,
        CASE WHEN p.user_id = @user THEN 'admin' ELSE m.role END AS role, p.user_id = @user AS owner
      FROM projects p LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = @user
      WHERE p.user_id = @user OR m.user_id = @user ORDER BY p.created_at DESC, p.id
    `).all({ user: userId }) as Array<Omit<AccessibleProject, 'owner'> & { owner: number }>
    return rows.map(row => ({ ...row, owner: row.owner === 1 }))
  }

  members(projectId: string): ProjectMember[] {
    const project = this.db.prepare('SELECT user_id AS ownerId, created_at AS addedAt FROM projects WHERE id = ?').get(projectId) as { ownerId: string; addedAt: string } | undefined
    if (!project) return []
    let ownerName = 'Owner'
    try {
      const profile = this.db.prepare('SELECT display_name AS name FROM profiles WHERE user_id = ?').get(project.ownerId) as { name: string } | undefined
      if (profile?.name) ownerName = profile.name
    } catch {
      // The profile table is created by another store and may not exist yet.
    }
    const others = this.db.prepare('SELECT user_id AS userId, display_name AS displayName, role, added_at AS addedAt FROM project_members WHERE project_id = ? ORDER BY added_at, user_id').all(projectId) as Array<Omit<ProjectMember, 'owner'>>
    return [{ userId: project.ownerId, displayName: ownerName, role: 'admin', owner: true, addedAt: project.addedAt }, ...others.map(member => ({ ...member, owner: false }))]
  }

  createInvite(projectId: string, role: ProjectRole, createdBy: string): { token: string; expiresAt: string } {
    const token = randomBytes(32).toString('base64url')
    const now = Date.now()
    const expiresAt = new Date(now + inviteTtlMs).toISOString()
    this.db.prepare('INSERT INTO project_invites (token_hash, project_id, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(hashToken(token), projectId, role, createdBy, new Date(now).toISOString(), expiresAt)
    return { token, expiresAt }
  }

  previewInvite(token: string): { projectName: string; role: ProjectRole } | undefined {
    const invite = this.db.prepare(`
      SELECT p.name AS projectName, i.role FROM project_invites i JOIN projects p ON p.id = i.project_id
      WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.expires_at > ?
    `).get(hashToken(token), new Date().toISOString()) as { projectName: string; role: ProjectRole } | undefined
    return invite
  }

  acceptInvite(userId: string, displayName: string, token: string): { projectId: string; role: ProjectRole } | 'invalid' | 'already-member' {
    return this.db.transaction(() => {
      const invite = this.db.prepare('SELECT project_id AS projectId, role FROM project_invites WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > ?')
        .get(hashToken(token), new Date().toISOString()) as { projectId: string; role: ProjectRole } | undefined
      if (!invite) return 'invalid' as const
      if (this.role(userId, invite.projectId)) return 'already-member' as const
      const now = new Date().toISOString()
      this.db.prepare('INSERT INTO project_members (project_id, user_id, role, display_name, added_at) VALUES (?, ?, ?, ?, ?)').run(invite.projectId, userId, invite.role, displayName, now)
      this.db.prepare('UPDATE project_invites SET accepted_by = ?, accepted_at = ? WHERE token_hash = ?').run(userId, now, hashToken(token))
      return invite
    })()
  }

  setMemberRole(projectId: string, userId: string, role: ProjectRole): boolean {
    return this.db.prepare('UPDATE project_members SET role = ? WHERE project_id = ? AND user_id = ?').run(role, projectId, userId).changes === 1
  }

  removeMember(projectId: string, userId: string): boolean {
    return this.db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(projectId, userId).changes === 1
  }

  update(userId: string, projectId: string, input: { name: string; description: string }): Project | undefined {
    if (this.role(userId, projectId) !== 'admin') return undefined
    const result = this.db.prepare('UPDATE projects SET name = ?, description = ? WHERE id = ?').run(input.name, input.description, projectId)
    return result.changes === 1 ? this.get(this.db.prepare('SELECT user_id AS owner FROM projects WHERE id = ?').pluck().get(projectId) as string, projectId) : undefined
  }

  // Removes the project and the repository link and AI sharing consents that belong to it. Repository contents are never touched.
  delete(userId: string, projectId: string): boolean {
    const tables = new Set((this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(row => row.name))
    return this.db.transaction(() => {
      if (!this.get(userId, projectId)) return false
      if (tables.has('github_project_links')) this.db.prepare('DELETE FROM github_project_links WHERE project_id = ?').run(projectId)
      if (tables.has('ai_project_consents')) this.db.prepare('DELETE FROM ai_project_consents WHERE project_id = ?').run(projectId)
      if (tables.has('project_azure_environments')) this.db.prepare('DELETE FROM project_azure_environments WHERE project_id = ?').run(projectId)
      if (tables.has('project_submissions')) this.db.prepare('DELETE FROM project_submissions WHERE project_id = ?').run(projectId)
      this.db.prepare('DELETE FROM project_members WHERE project_id = ?').run(projectId)
      this.db.prepare('DELETE FROM project_invites WHERE project_id = ?').run(projectId)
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
