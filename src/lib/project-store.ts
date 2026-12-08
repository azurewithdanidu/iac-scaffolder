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
export type OrganizationRole = 'owner' | 'admin' | 'member'
export type OrganizationInviteRole = 'owner' | 'admin' | 'member'
export interface Organization { id: string; name: string; personal: boolean; createdAt: string }
export interface OrganizationSummary extends Organization { role: OrganizationRole; projectCount: number }
export interface OrganizationMember { userId: string; displayName: string; role: OrganizationRole; addedAt: string }
export interface ProjectMember { userId: string; displayName: string; role: ProjectRole; owner: boolean; addedAt: string }
// The organization's central landing zone: a project whose repository is the organization's landing zone link, not a project link.
export interface LandingZoneProject { id: string; name: string; organizationId: string; organizationName: string; role: ProjectRole; owner: boolean }
export type ProjectKind = 'standard' | 'landing-zone'
export interface AccessibleProject extends Project { kind: ProjectKind; role: ProjectRole; owner: boolean; organizationId: string; organizationName: string }

const roleRank: Record<OrganizationRole, number> = { member: 0, admin: 1, owner: 2 }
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
      CREATE TABLE IF NOT EXISTS organizations (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, personal INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS organization_members (
        organization_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
        display_name TEXT NOT NULL, added_at TEXT NOT NULL, PRIMARY KEY (organization_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS organization_members_user_id ON organization_members(user_id);
      CREATE TABLE IF NOT EXISTS organization_invites (
        token_hash TEXT PRIMARY KEY, organization_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
        created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, accepted_by TEXT, accepted_at TEXT
      );
      CREATE TABLE IF NOT EXISTS project_invites (
        token_hash TEXT PRIMARY KEY, project_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'developer')),
        created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, accepted_by TEXT, accepted_at TEXT
      );
    `)
    this.allowOwnerInvites()
    if (!(this.db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>).some(column => column.name === 'org_id')) {
      this.db.exec('ALTER TABLE projects ADD COLUMN org_id TEXT')
    }
    if (!(this.db.prepare('PRAGMA table_info(organizations)').all() as Array<{ name: string }>).some(column => column.name === 'github_installation_id')) {
      this.db.exec('ALTER TABLE organizations ADD COLUMN github_installation_id INTEGER')
    }
    if (!(this.db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>).some(column => column.name === 'kind')) {
      this.db.exec("ALTER TABLE projects ADD COLUMN kind TEXT NOT NULL DEFAULT 'standard'")
    }
    this.db.exec('CREATE INDEX IF NOT EXISTS projects_org_id ON projects(org_id)')
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS projects_one_landing_zone ON projects(org_id) WHERE kind = 'landing-zone'")
    this.backfillPersonalOrganizations()
  }

  // An organization can have several owners, so an invitation can be as owner. Databases created earlier limit invitations to admin or member in the table
  // itself, which SQLite can only change by rebuilding the table.
  private allowOwnerInvites() {
    const table = this.db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'organization_invites'").get() as { sql: string } | undefined
    if (!table || table.sql.includes("'owner'")) return
    this.db.transaction(() => {
      this.db.exec(`
        ALTER TABLE organization_invites RENAME TO organization_invites_before_owners;
        CREATE TABLE organization_invites (
          token_hash TEXT PRIMARY KEY, organization_id TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
          created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, accepted_by TEXT, accepted_at TEXT
        );
        INSERT INTO organization_invites SELECT token_hash, organization_id, role, created_by, created_at, expires_at, accepted_by, accepted_at FROM organization_invites_before_owners;
        DROP TABLE organization_invites_before_owners;
      `)
    })()
  }

  // Projects created before organizations existed move into a personal organisation owned by their creator.
  private backfillPersonalOrganizations() {
    const owners = this.db.prepare('SELECT DISTINCT user_id AS userId FROM projects WHERE org_id IS NULL').all() as Array<{ userId: string }>
    for (const { userId } of owners) {
      const orgId = this.personalOrganization(userId)
      this.db.prepare('UPDATE projects SET org_id = ? WHERE user_id = ? AND org_id IS NULL').run(orgId, userId)
    }
  }

  private displayNameOf(userId: string): string {
    try {
      const profile = this.db.prepare('SELECT display_name AS name FROM profiles WHERE user_id = ?').get(userId) as { name: string } | undefined
      if (profile?.name) return profile.name
    } catch {
      // The profile table is created by another store and may not exist yet.
    }
    return 'Owner'
  }

  personalOrganization(userId: string, displayName?: string): string {
    const existing = this.db.prepare(`
      SELECT o.id FROM organizations o JOIN organization_members m ON m.organization_id = o.id
      WHERE o.personal = 1 AND o.created_by = ? AND m.user_id = ?
    `).get(userId, userId) as { id: string } | undefined
    if (existing) return existing.id
    const id = randomUUID()
    const now = new Date().toISOString()
    const name = displayName || this.displayNameOf(userId)
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO organizations (id, name, personal, created_by, created_at) VALUES (?, ?, 1, ?, ?)').run(id, `${name}’s workspace`.slice(0, 100), userId, now)
      this.db.prepare("INSERT INTO organization_members (organization_id, user_id, role, display_name, added_at) VALUES (?, ?, 'owner', ?, ?)").run(id, userId, name, now)
    })()
    return id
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
    return this.insertProject(userId, this.personalOrganization(userId), input)
  }

  // Any organisation member can create a project; the creator becomes its owner and admin.
  createIn(userId: string, organizationId: string, input: { name: string; description: string }): Project | null {
    if (!this.organizationRole(userId, organizationId)) return null
    return this.insertProject(userId, organizationId, input)
  }

  private insertProject(userId: string, organizationId: string, input: { name: string; description: string }): Project {
    const project = { id: randomUUID(), ...input, createdAt: new Date().toISOString() }
    this.db.prepare('INSERT INTO projects (id, user_id, name, description, created_at, org_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(project.id, userId, project.name, project.description, project.createdAt, organizationId)
    return project
  }

  role(userId: string, projectId: string): ProjectRole | null {
    if (this.db.prepare('SELECT 1 FROM projects WHERE id = ? AND user_id = ?').get(projectId, userId)) return 'admin'
    const orgRole = this.db.prepare(`
      SELECT m.role FROM projects p JOIN organization_members m ON m.organization_id = p.org_id AND m.user_id = ? WHERE p.id = ?
    `).get(userId, projectId) as { role: OrganizationRole } | undefined
    if (orgRole && (orgRole.role === 'owner' || orgRole.role === 'admin')) return 'admin'
    const member = this.db.prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?').get(projectId, userId) as { role: ProjectRole } | undefined
    return member?.role ?? null
  }

  access(userId: string, projectId: string): AccessibleProject | undefined {
    const project = this.db.prepare(`
      SELECT p.id, p.name, p.description, p.created_at AS createdAt, p.user_id AS ownerId, p.org_id AS organizationId, o.name AS organizationName, p.kind
      FROM projects p JOIN organizations o ON o.id = p.org_id WHERE p.id = ?
    `).get(projectId) as (Project & { ownerId: string; organizationId: string; organizationName: string; kind: ProjectKind }) | undefined
    const role = project ? this.role(userId, projectId) : null
    if (!project || !role) return undefined
    return { id: project.id, name: project.name, description: project.description, createdAt: project.createdAt, kind: project.kind, role, owner: project.ownerId === userId, organizationId: project.organizationId, organizationName: project.organizationName }
  }

  listAccessible(userId: string): AccessibleProject[] {
    const rows = this.db.prepare(`
      SELECT p.id, p.name, p.description, p.created_at AS createdAt, p.kind, p.org_id AS organizationId, o.name AS organizationName,
        CASE WHEN p.user_id = @user OR om.role IN ('owner', 'admin') THEN 'admin' ELSE m.role END AS role, p.user_id = @user AS owner
      FROM projects p
      JOIN organizations o ON o.id = p.org_id
      LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = @user
      LEFT JOIN organization_members om ON om.organization_id = p.org_id AND om.user_id = @user
      WHERE p.user_id = @user OR m.user_id = @user OR om.role IN ('owner', 'admin') ORDER BY o.name, p.created_at DESC, p.id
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
      const now = new Date().toISOString()
      const current = this.db.prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?').get(invite.projectId, userId) as { role: ProjectRole } | undefined
      if (current) {
        // An invitation as admin promotes a developer; it never lowers anyone's role.
        if (current.role !== 'developer' || invite.role !== 'admin') return 'already-member' as const
        this.db.prepare("UPDATE project_members SET role = 'admin' WHERE project_id = ? AND user_id = ?").run(invite.projectId, userId)
      } else {
        if (this.role(userId, invite.projectId)) return 'already-member' as const
        this.db.prepare('INSERT INTO project_members (project_id, user_id, role, display_name, added_at) VALUES (?, ?, ?, ?, ?)').run(invite.projectId, userId, invite.role, displayName, now)
      }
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
      if (!this.get(userId, projectId) && !this.isOrganizationAdminOfProject(userId, projectId)) return false
      if (tables.has('github_project_links')) this.db.prepare('DELETE FROM github_project_links WHERE project_id = ?').run(projectId)
      if (tables.has('ai_project_consents')) this.db.prepare('DELETE FROM ai_project_consents WHERE project_id = ?').run(projectId)
      if (tables.has('project_azure_environments')) this.db.prepare('DELETE FROM project_azure_environments WHERE project_id = ?').run(projectId)
      if (tables.has('project_submissions')) this.db.prepare('DELETE FROM project_submissions WHERE project_id = ?').run(projectId)
      this.db.prepare('DELETE FROM project_members WHERE project_id = ?').run(projectId)
      this.db.prepare('DELETE FROM project_invites WHERE project_id = ?').run(projectId)
      return this.db.prepare('DELETE FROM projects WHERE id = ?').run(projectId).changes === 1
    })()
  }

  private isOrganizationAdminOfProject(userId: string, projectId: string): boolean {
    return !!this.db.prepare(`
      SELECT 1 FROM projects p JOIN organization_members m ON m.organization_id = p.org_id
      WHERE p.id = ? AND m.user_id = ? AND m.role IN ('owner', 'admin')
    `).get(projectId, userId)
  }

  organizationRole(userId: string, organizationId: string): OrganizationRole | null {
    const row = this.db.prepare('SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?').get(organizationId, userId) as { role: OrganizationRole } | undefined
    return row?.role ?? null
  }

  organizations(userId: string): OrganizationSummary[] {
    this.personalOrganization(userId)
    const rows = this.db.prepare(`
      SELECT o.id, o.name, o.personal, o.created_at AS createdAt, m.role, (SELECT COUNT(*) FROM projects p WHERE p.org_id = o.id) AS projectCount
      FROM organizations o JOIN organization_members m ON m.organization_id = o.id WHERE m.user_id = ? ORDER BY o.personal DESC, o.name
    `).all(userId) as Array<Omit<OrganizationSummary, 'personal'> & { personal: number }>
    return rows.map(row => ({ ...row, personal: row.personal === 1 }))
  }

  organization(organizationId: string): Organization | undefined {
    const row = this.db.prepare('SELECT id, name, personal, created_at AS createdAt FROM organizations WHERE id = ?').get(organizationId) as (Omit<Organization, 'personal'> & { personal: number }) | undefined
    return row && { ...row, personal: row.personal === 1 }
  }

  createOrganization(userId: string, displayName: string, name: string): Organization {
    const id = randomUUID()
    const now = new Date().toISOString()
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO organizations (id, name, personal, created_by, created_at) VALUES (?, ?, 0, ?, ?)').run(id, name, userId, now)
      this.db.prepare("INSERT INTO organization_members (organization_id, user_id, role, display_name, added_at) VALUES (?, ?, 'owner', ?, ?)").run(id, userId, displayName, now)
    })()
    return { id, name, personal: false, createdAt: now }
  }

  renameOrganization(organizationId: string, name: string): boolean {
    return this.db.prepare('UPDATE organizations SET name = ? WHERE id = ?').run(name, organizationId).changes === 1
  }

  // An organisation can only be deleted by its owner once it has no projects; personal organisations stay.
  deleteOrganization(organizationId: string): 'deleted' | 'not-empty' | 'personal' | 'missing' {
    const organization = this.organization(organizationId)
    if (!organization) return 'missing'
    if (organization.personal) return 'personal'
    if (this.db.prepare('SELECT 1 FROM projects WHERE org_id = ?').get(organizationId)) return 'not-empty'
    const tables = new Set((this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(row => row.name))
    this.db.transaction(() => {
      if (tables.has('organization_landing_zones')) this.db.prepare('DELETE FROM organization_landing_zones WHERE organization_id = ?').run(organizationId)
      this.db.prepare('DELETE FROM organization_members WHERE organization_id = ?').run(organizationId)
      this.db.prepare('DELETE FROM organization_invites WHERE organization_id = ?').run(organizationId)
      this.db.prepare('DELETE FROM organizations WHERE id = ?').run(organizationId)
    })()
    return 'deleted'
  }

  organizationMembers(organizationId: string): OrganizationMember[] {
    return this.db.prepare(`
      SELECT user_id AS userId, display_name AS displayName, role, added_at AS addedAt FROM organization_members
      WHERE organization_id = ? ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, added_at, user_id
    `).all(organizationId) as OrganizationMember[]
  }

  createOrganizationInvite(organizationId: string, role: OrganizationInviteRole, createdBy: string): { token: string; expiresAt: string } {
    const token = randomBytes(32).toString('base64url')
    const now = Date.now()
    const expiresAt = new Date(now + inviteTtlMs).toISOString()
    this.db.prepare('INSERT INTO organization_invites (token_hash, organization_id, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(hashToken(token), organizationId, role, createdBy, new Date(now).toISOString(), expiresAt)
    return { token, expiresAt }
  }

  previewOrganizationInvite(token: string): { organizationName: string; role: OrganizationInviteRole } | undefined {
    return this.db.prepare(`
      SELECT o.name AS organizationName, i.role FROM organization_invites i JOIN organizations o ON o.id = i.organization_id
      WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.expires_at > ?
    `).get(hashToken(token), new Date().toISOString()) as { organizationName: string; role: OrganizationInviteRole } | undefined
  }

  acceptOrganizationInvite(userId: string, displayName: string, token: string): { organizationId: string; role: OrganizationInviteRole } | 'invalid' | 'already-member' {
    return this.db.transaction(() => {
      const invite = this.db.prepare('SELECT organization_id AS organizationId, role FROM organization_invites WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > ?')
        .get(hashToken(token), new Date().toISOString()) as { organizationId: string; role: OrganizationInviteRole } | undefined
      if (!invite) return 'invalid' as const
      const now = new Date().toISOString()
      const current = this.organizationRole(userId, invite.organizationId)
      if (current) {
        // An invitation promotes someone to a higher role and never lowers anyone's.
        if (roleRank[invite.role] <= roleRank[current]) return 'already-member' as const
        this.db.prepare('UPDATE organization_members SET role = ? WHERE organization_id = ? AND user_id = ?').run(invite.role, invite.organizationId, userId)
      } else {
        this.db.prepare('INSERT INTO organization_members (organization_id, user_id, role, display_name, added_at) VALUES (?, ?, ?, ?, ?)').run(invite.organizationId, userId, invite.role, displayName, now)
      }
      this.db.prepare('UPDATE organization_invites SET accepted_by = ?, accepted_at = ? WHERE token_hash = ?').run(userId, now, hashToken(token))
      return invite
    })()
  }

  ownerCount(organizationId: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS count FROM organization_members WHERE organization_id = ? AND role = 'owner'").get(organizationId) as { count: number }).count
  }

  // An organization has one or more owners, never none: the last owner cannot be demoted or removed.
  setOrganizationMemberRole(organizationId: string, userId: string, role: OrganizationRole): boolean {
    return this.db.transaction(() => {
      const current = this.organizationRole(userId, organizationId)
      if (!current || (current === 'owner' && role !== 'owner' && this.ownerCount(organizationId) <= 1)) return false
      return this.db.prepare('UPDATE organization_members SET role = ? WHERE organization_id = ? AND user_id = ?').run(role, organizationId, userId).changes === 1
    })()
  }

  removeOrganizationMember(organizationId: string, userId: string): boolean {
    return this.db.transaction(() => {
      const current = this.organizationRole(userId, organizationId)
      if (!current || (current === 'owner' && this.ownerCount(organizationId) <= 1)) return false
      return this.db.prepare('DELETE FROM organization_members WHERE organization_id = ? AND user_id = ?').run(organizationId, userId).changes === 1
    })()
  }

  /** The organisation's own projects, used to show where a project sits. */
  projectsOfOrganization(organizationId: string): Array<{ id: string; name: string }> {
    return this.db.prepare("SELECT id, name FROM projects WHERE org_id = ? ORDER BY name").all(organizationId) as Array<{ id: string; name: string }>
  }

  // The landing zone is one project per organization, created by an owner. People reach it as project members;
  // organization owners and admins are admins of it, as of every project.
  createLandingZoneProject(userId: string, organizationId: string, name: string): LandingZoneProject | 'forbidden' | 'exists' {
    if (this.organizationRole(userId, organizationId) !== 'owner') return 'forbidden'
    if (this.landingZoneOf(organizationId)) return 'exists'
    const id = randomUUID()
    this.db.prepare("INSERT INTO projects (id, user_id, name, description, created_at, org_id, kind) VALUES (?, ?, ?, '', ?, ?, 'landing-zone')")
      .run(id, userId, name, new Date().toISOString(), organizationId)
    return this.landingZone(userId, id) as LandingZoneProject
  }

  // Everyone who can approve changes to a project: its owner, its admins, and the owners and admins of its organization.
  adminsOfProject(projectId: string): string[] {
    const rows = this.db.prepare(`
      SELECT user_id AS id FROM projects WHERE id = @project
      UNION SELECT user_id FROM project_members WHERE project_id = @project AND role = 'admin'
      UNION SELECT m.user_id FROM projects p JOIN organization_members m ON m.organization_id = p.org_id WHERE p.id = @project AND m.role IN ('owner', 'admin')
    `).all({ project: projectId }) as Array<{ id: string }>
    return rows.map(row => row.id)
  }

  projectName(projectId: string): string | undefined {
    return (this.db.prepare('SELECT name FROM projects WHERE id = ?').get(projectId) as { name: string } | undefined)?.name
  }

  isLandingZone(projectId: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM projects WHERE id = ? AND kind = 'landing-zone'").get(projectId)
  }

  landingZoneOf(organizationId: string): { id: string; name: string } | undefined {
    return this.db.prepare("SELECT id, name FROM projects WHERE org_id = ? AND kind = 'landing-zone'").get(organizationId) as { id: string; name: string } | undefined
  }

  landingZone(userId: string, projectId: string): LandingZoneProject | undefined {
    const row = this.db.prepare(`
      SELECT p.id, p.name, p.org_id AS organizationId, o.name AS organizationName, p.user_id AS ownerId
      FROM projects p JOIN organizations o ON o.id = p.org_id WHERE p.id = ? AND p.kind = 'landing-zone'
    `).get(projectId) as { id: string; name: string; organizationId: string; organizationName: string; ownerId: string } | undefined
    const role = row ? this.role(userId, projectId) : null
    return row && role ? { id: row.id, name: row.name, organizationId: row.organizationId, organizationName: row.organizationName, role, owner: row.ownerId === userId } : undefined
  }

  landingZones(userId: string): LandingZoneProject[] {
    const ids = this.db.prepare("SELECT id FROM projects WHERE kind = 'landing-zone'").all() as Array<{ id: string }>
    return ids.flatMap(({ id }) => this.landingZone(userId, id) ?? []).sort((left, right) => left.organizationName.localeCompare(right.organizationName))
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
