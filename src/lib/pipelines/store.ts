import type Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { databasePath, openDatabase } from '../database'
import type { PipelineRole } from './templates'

export type PipelineStatus = 'draft' | 'waiting-for-access' | 'ready' | 'pull-request-open' | 'merged'
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'revoked'

export interface Pipeline {
  id: string
  projectId: string
  name: string
  templateId: string
  templateVersion: number
  config: Record<string, unknown>
  status: PipelineStatus
  workflowPath: string | null
  oidcRequestId: string | null
  azureTenantId: string | null
  azureSubscriptionId: string | null
  azureClientId: string | null
  prNumber: number | null
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
}

export interface OidcRequest {
  id: string
  organizationId: string
  projectId: string
  pipelineId: string | null
  requestedBy: string
  requestedByName: string
  status: RequestStatus
  purpose: string
  githubOwner: string
  githubRepo: string
  branch: string
  subject: string
  tenantId: string
  subscriptionId: string
  scopeKind: 'resourceGroup' | 'subscription'
  resourceGroup: string | null
  role: PipelineRole
  appName: string
  justification: string
  createdAt: string
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: string | null
  decisionNote: string | null
  method: 'azure' | 'manual' | null
  clientId: string | null
  grantedTenantId: string | null
  grantedSubscriptionId: string | null
  grantedRole: string | null
  applicationObjectId: string | null
  servicePrincipalObjectId: string | null
  roleAssignmentId: string | null
  steps: string[]
  lastError: string | null
}

export interface NewRequest {
  organizationId: string
  projectId: string
  pipelineId?: string | null
  requestedBy: string
  requestedByName: string
  purpose: string
  githubOwner: string
  githubRepo: string
  branch: string
  subject: string
  tenantId: string
  subscriptionId: string
  scopeKind: 'resourceGroup' | 'subscription'
  resourceGroup?: string | null
  role: PipelineRole
  appName: string
  justification: string
}

// What the owner returns when approving: the identity that now exists in Azure.
export interface Granted {
  method: 'azure' | 'manual'
  clientId: string
  tenantId: string
  subscriptionId: string
  role: string
  note?: string
  applicationObjectId?: string
  servicePrincipalObjectId?: string
  roleAssignmentId?: string
  steps?: string[]
}

type Row = Record<string, unknown>
const text = (value: unknown) => value === null || value === undefined ? null : String(value)

function toPipeline(row: Row): Pipeline {
  return {
    id: String(row.id), projectId: String(row.project_id), name: String(row.name), templateId: String(row.template_id), templateVersion: Number(row.template_version),
    config: JSON.parse(String(row.config_json)), status: row.status as PipelineStatus, workflowPath: text(row.workflow_path), oidcRequestId: text(row.oidc_request_id),
    azureTenantId: text(row.azure_tenant_id), azureSubscriptionId: text(row.azure_subscription_id), azureClientId: text(row.azure_client_id), prNumber: row.pr_number === null ? null : Number(row.pr_number),
    createdBy: String(row.created_by), createdByName: String(row.created_by_name), createdAt: String(row.created_at), updatedAt: String(row.updated_at),
  }
}

function toRequest(row: Row): OidcRequest {
  return {
    id: String(row.id), organizationId: String(row.organization_id), projectId: String(row.project_id), pipelineId: text(row.pipeline_id), requestedBy: String(row.requested_by),
    requestedByName: String(row.requested_by_name), status: row.status as RequestStatus, purpose: String(row.purpose), githubOwner: String(row.github_owner), githubRepo: String(row.github_repo),
    branch: String(row.branch), subject: String(row.subject), tenantId: String(row.tenant_id), subscriptionId: String(row.subscription_id), scopeKind: row.scope_kind as OidcRequest['scopeKind'],
    resourceGroup: text(row.resource_group), role: row.role as PipelineRole, appName: String(row.app_name), justification: String(row.justification), createdAt: String(row.created_at),
    decidedBy: text(row.decided_by), decidedByName: text(row.decided_by_name), decidedAt: text(row.decided_at), decisionNote: text(row.decision_note), method: row.method as OidcRequest['method'],
    clientId: text(row.client_id), grantedTenantId: text(row.granted_tenant_id), grantedSubscriptionId: text(row.granted_subscription_id), grantedRole: text(row.granted_role),
    applicationObjectId: text(row.application_object_id), servicePrincipalObjectId: text(row.service_principal_object_id), roleAssignmentId: text(row.role_assignment_id),
    steps: row.steps_json ? JSON.parse(String(row.steps_json)) : [], lastError: text(row.last_error),
  }
}

export class PipelineStore {
  private readonly db: Database.Database

  constructor(filePath: string) {
    this.db = openDatabase(filePath)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pipelines (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, template_id TEXT NOT NULL, template_version INTEGER NOT NULL, config_json TEXT NOT NULL,
        status TEXT NOT NULL, workflow_path TEXT, oidc_request_id TEXT, azure_tenant_id TEXT, azure_subscription_id TEXT, azure_client_id TEXT, pr_number INTEGER,
        created_by TEXT NOT NULL, created_by_name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pipelines_project ON pipelines(project_id);
      CREATE TABLE IF NOT EXISTS oidc_requests (
        id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, project_id TEXT NOT NULL, pipeline_id TEXT, requested_by TEXT NOT NULL, requested_by_name TEXT NOT NULL,
        status TEXT NOT NULL, purpose TEXT NOT NULL, github_owner TEXT NOT NULL, github_repo TEXT NOT NULL, branch TEXT NOT NULL, subject TEXT NOT NULL,
        tenant_id TEXT NOT NULL, subscription_id TEXT NOT NULL, scope_kind TEXT NOT NULL, resource_group TEXT, role TEXT NOT NULL, app_name TEXT NOT NULL, justification TEXT NOT NULL,
        created_at TEXT NOT NULL, decided_by TEXT, decided_by_name TEXT, decided_at TEXT, decision_note TEXT, method TEXT, client_id TEXT, granted_tenant_id TEXT,
        granted_subscription_id TEXT, granted_role TEXT, application_object_id TEXT, service_principal_object_id TEXT, role_assignment_id TEXT, steps_json TEXT, last_error TEXT
      );
      CREATE INDEX IF NOT EXISTS oidc_requests_org ON oidc_requests(organization_id, status);
      CREATE INDEX IF NOT EXISTS oidc_requests_user ON oidc_requests(requested_by);
    `)
  }

  // Pipelines

  createPipeline(input: { projectId: string; name: string; templateId: string; templateVersion: number; config: Record<string, unknown>; createdBy: string; createdByName: string }): Pipeline {
    const now = new Date().toISOString()
    const id = randomUUID()
    this.db.prepare(`
      INSERT INTO pipelines (id, project_id, name, template_id, template_version, config_json, status, created_by, created_by_name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)
    `).run(id, input.projectId, input.name, input.templateId, input.templateVersion, JSON.stringify(input.config), input.createdBy, input.createdByName, now, now)
    return this.pipeline(id) as Pipeline
  }

  pipeline(id: string): Pipeline | undefined {
    const row = this.db.prepare('SELECT * FROM pipelines WHERE id = ?').get(id) as Row | undefined
    return row && toPipeline(row)
  }

  pipelinesOf(projectIds: string[]): Pipeline[] {
    if (!projectIds.length) return []
    const marks = projectIds.map(() => '?').join(',')
    return (this.db.prepare(`SELECT * FROM pipelines WHERE project_id IN (${marks}) ORDER BY updated_at DESC, id`).all(...projectIds) as Row[]).map(toPipeline)
  }

  updatePipeline(id: string, patch: Partial<Pick<Pipeline, 'name' | 'config' | 'status' | 'workflowPath' | 'oidcRequestId' | 'azureTenantId' | 'azureSubscriptionId' | 'azureClientId' | 'prNumber'>>): Pipeline | undefined {
    const current = this.pipeline(id)
    if (!current) return undefined
    const next = { ...current, ...patch }
    this.db.prepare(`
      UPDATE pipelines SET name = ?, config_json = ?, status = ?, workflow_path = ?, oidc_request_id = ?, azure_tenant_id = ?, azure_subscription_id = ?, azure_client_id = ?, pr_number = ?, updated_at = ?
      WHERE id = ?
    `).run(next.name, JSON.stringify(next.config), next.status, next.workflowPath, next.oidcRequestId, next.azureTenantId, next.azureSubscriptionId, next.azureClientId, next.prNumber, new Date().toISOString(), id)
    return this.pipeline(id)
  }

  deletePipeline(id: string): boolean {
    return this.db.prepare("DELETE FROM pipelines WHERE id = ? AND status IN ('draft', 'waiting-for-access')").run(id).changes === 1
  }

  // Requests

  createRequest(input: NewRequest): OidcRequest {
    const id = randomUUID()
    this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO oidc_requests (id, organization_id, project_id, pipeline_id, requested_by, requested_by_name, status, purpose, github_owner, github_repo, branch, subject,
          tenant_id, subscription_id, scope_kind, resource_group, role, app_name, justification, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, input.organizationId, input.projectId, input.pipelineId ?? null, input.requestedBy, input.requestedByName, input.purpose, input.githubOwner, input.githubRepo, input.branch, input.subject,
        input.tenantId, input.subscriptionId, input.scopeKind, input.resourceGroup ?? null, input.role, input.appName, input.justification, new Date().toISOString())
      if (input.pipelineId) this.db.prepare("UPDATE pipelines SET oidc_request_id = ?, status = 'waiting-for-access', updated_at = ? WHERE id = ?").run(id, new Date().toISOString(), input.pipelineId)
    })()
    return this.request(id) as OidcRequest
  }

  request(id: string): OidcRequest | undefined {
    const row = this.db.prepare('SELECT * FROM oidc_requests WHERE id = ?').get(id) as Row | undefined
    return row && toRequest(row)
  }

  requestsBy(userId: string): OidcRequest[] {
    return (this.db.prepare('SELECT * FROM oidc_requests WHERE requested_by = ? ORDER BY created_at DESC, id').all(userId) as Row[]).map(toRequest)
  }

  requestsOf(organizationIds: string[], statuses?: RequestStatus[]): OidcRequest[] {
    if (!organizationIds.length) return []
    const orgMarks = organizationIds.map(() => '?').join(',')
    const filter = statuses?.length ? ` AND status IN (${statuses.map(() => '?').join(',')})` : ''
    return (this.db.prepare(`SELECT * FROM oidc_requests WHERE organization_id IN (${orgMarks})${filter} ORDER BY created_at DESC, id`).all(...organizationIds, ...(statuses ?? [])) as Row[]).map(toRequest)
  }

  pendingCount(organizationIds: string[]): number {
    if (!organizationIds.length) return 0
    return (this.db.prepare(`SELECT COUNT(*) AS count FROM oidc_requests WHERE status = 'pending' AND organization_id IN (${organizationIds.map(() => '?').join(',')})`).get(...organizationIds) as { count: number }).count
  }

  // The owner returns the identity. The requester's pipeline, if there is one, now has what it needs.
  approve(id: string, decider: { id: string; name: string }, granted: Granted): OidcRequest | 'not-pending' | 'missing' {
    return this.db.transaction(() => {
      const current = this.request(id)
      if (!current) return 'missing' as const
      if (current.status !== 'pending') return 'not-pending' as const
      const now = new Date().toISOString()
      this.db.prepare(`
        UPDATE oidc_requests SET status = 'approved', decided_by = ?, decided_by_name = ?, decided_at = ?, decision_note = ?, method = ?, client_id = ?, granted_tenant_id = ?, granted_subscription_id = ?,
          granted_role = ?, application_object_id = ?, service_principal_object_id = ?, role_assignment_id = ?, steps_json = ?, last_error = NULL WHERE id = ?
      `).run(decider.id, decider.name, now, granted.note ?? null, granted.method, granted.clientId, granted.tenantId, granted.subscriptionId, granted.role,
        granted.applicationObjectId ?? null, granted.servicePrincipalObjectId ?? null, granted.roleAssignmentId ?? null, JSON.stringify(granted.steps ?? []), id)
      this.db.prepare(`
        UPDATE pipelines SET azure_tenant_id = ?, azure_subscription_id = ?, azure_client_id = ?, status = 'ready', updated_at = ?
        WHERE oidc_request_id = ? AND status = 'waiting-for-access'
      `).run(granted.tenantId, granted.subscriptionId, granted.clientId, now, id)
      return this.request(id) as OidcRequest
    })()
  }

  reject(id: string, decider: { id: string; name: string }, note: string): OidcRequest | 'not-pending' | 'missing' {
    return this.closePending(id, 'rejected', decider, note)
  }

  cancel(id: string, userId: string): OidcRequest | 'not-pending' | 'missing' | 'not-requester' {
    const current = this.request(id)
    if (current && current.requestedBy !== userId) return 'not-requester'
    return this.closePending(id, 'cancelled', { id: userId, name: current?.requestedByName ?? '' }, null)
  }

  revoke(id: string, decider: { id: string; name: string }, note: string): OidcRequest | 'not-approved' | 'missing' {
    return this.db.transaction(() => {
      const current = this.request(id)
      if (!current) return 'missing' as const
      if (current.status !== 'approved') return 'not-approved' as const
      this.db.prepare("UPDATE oidc_requests SET status = 'revoked', decided_by = ?, decided_by_name = ?, decided_at = ?, decision_note = ? WHERE id = ?").run(decider.id, decider.name, new Date().toISOString(), note, id)
      // The pipeline no longer has an identity it may use; its owner asks again.
      this.db.prepare("UPDATE pipelines SET status = 'draft', azure_client_id = NULL, azure_tenant_id = NULL, azure_subscription_id = NULL, updated_at = ? WHERE oidc_request_id = ? AND status IN ('ready', 'waiting-for-access')").run(new Date().toISOString(), id)
      return this.request(id) as OidcRequest
    })()
  }

  // A failed attempt to create the identity in Azure leaves the request pending, with what was done and why it stopped.
  recordError(id: string, error: string, steps: string[]) {
    this.db.prepare("UPDATE oidc_requests SET last_error = ?, steps_json = ? WHERE id = ? AND status = 'pending'").run(error, JSON.stringify(steps), id)
  }

  private closePending(id: string, status: 'rejected' | 'cancelled', decider: { id: string; name: string }, note: string | null): OidcRequest | 'not-pending' | 'missing' {
    return this.db.transaction(() => {
      const current = this.request(id)
      if (!current) return 'missing' as const
      if (current.status !== 'pending') return 'not-pending' as const
      this.db.prepare('UPDATE oidc_requests SET status = ?, decided_by = ?, decided_by_name = ?, decided_at = ?, decision_note = ? WHERE id = ?').run(status, decider.id, decider.name, new Date().toISOString(), note, id)
      this.db.prepare("UPDATE pipelines SET status = 'draft', updated_at = ? WHERE oidc_request_id = ? AND status = 'waiting-for-access'").run(new Date().toISOString(), id)
      return this.request(id) as OidcRequest
    })()
  }

  close() {
    this.db.close()
  }
}

let store: PipelineStore | undefined
export function getPipelineStore(): PipelineStore {
  if (!store) store = new PipelineStore(databasePath())
  return store
}
