import { DefaultAzureCredential } from '@azure/identity'
import type Database from 'better-sqlite3'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { databasePath, openDatabase } from '../database'

export type EnvironmentStatus = 'connected' | 'read-only' | 'no-access' | 'not-found' | 'unreachable'

export interface AzureEnvironment {
  projectId: string
  tenantId: string
  subscriptionId: string
  resourceGroup: string
  status: EnvironmentStatus
  message: string
  checkedAt: string
}

export const environmentInput = z.object({
  tenantId: z.string().uuid('Enter the tenant ID as a GUID.'),
  subscriptionId: z.string().uuid('Enter the subscription ID as a GUID.'),
  resourceGroup: z.string().trim().min(1).max(90).regex(/^[\w.()-]+$/, 'Use letters, numbers, dots, dashes, underscores or brackets.'),
}).strict()

export type EnvironmentInput = z.infer<typeof environmentInput>
type Fetcher = typeof fetch
type TokenProvider = (tenantId: string) => Promise<string>

const messages: Record<EnvironmentStatus, string> = {
  connected: 'CloudBlueprint can read and change resources in this resource group.',
  'read-only': 'CloudBlueprint can read this resource group but cannot change it. Grant Contributor to deploy.',
  'no-access': 'CloudBlueprint has no access to this resource group. Grant its identity a role on the resource group.',
  'not-found': 'The resource group was not found in that subscription.',
  unreachable: 'Azure could not be reached. Try again shortly.',
}

export const platformIdentity = () => ({
  name: process.env.AZURE_PLATFORM_IDENTITY_NAME ?? null,
  principalId: process.env.AZURE_PLATFORM_PRINCIPAL_ID ?? null,
})

const defaultToken: TokenProvider = async tenantId => {
  const token = await new DefaultAzureCredential({ tenantId }).getToken('https://management.azure.com/.default')
  return token.token
}

// A resource group counts as writable when any permission entry allows write actions without excluding them.
function canWrite(permissions: Array<{ actions?: string[]; notActions?: string[] }>): boolean {
  return permissions.some(entry => (entry.actions ?? []).some(action => action === '*' || action === '*/write' || action === 'Microsoft.Resources/deployments/write') &&
    !(entry.notActions ?? []).some(action => action === '*' || action === '*/write'))
}

export async function verifyEnvironment(input: EnvironmentInput, getToken: TokenProvider = defaultToken, fetcher: Fetcher = fetch): Promise<EnvironmentStatus> {
  let token: string
  try { token = await getToken(input.tenantId) } catch { return 'no-access' }
  const base = `https://management.azure.com/subscriptions/${input.subscriptionId}/resourceGroups/${encodeURIComponent(input.resourceGroup)}`
  const headers = { Authorization: `Bearer ${token}` }
  try {
    const group = await fetcher(`${base}?api-version=2021-04-01`, { headers, cache: 'no-store' })
    if (group.status === 404) return 'not-found'
    if (group.status === 401 || group.status === 403) return 'no-access'
    if (!group.ok) return 'unreachable'
    const permissions = await fetcher(`${base}/providers/Microsoft.Authorization/permissions?api-version=2022-04-01`, { headers, cache: 'no-store' })
    if (!permissions.ok) return 'read-only'
    const body = await permissions.json() as { value?: Array<{ actions?: string[]; notActions?: string[] }> }
    return canWrite(body.value ?? []) ? 'connected' : 'read-only'
  } catch {
    return 'unreachable'
  }
}

export class AzureEnvironmentStore {
  private readonly db: Database.Database
  constructor(filePath: string) {
    this.db = openDatabase(filePath)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS project_azure_environments (
        project_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, subscription_id TEXT NOT NULL,
        resource_group TEXT NOT NULL, status TEXT NOT NULL, checked_at TEXT NOT NULL, updated_by TEXT NOT NULL
      );
    `)
  }
  get(projectId: string): AzureEnvironment | null {
    const row = this.db.prepare(`SELECT project_id, tenant_id, subscription_id, resource_group, status, checked_at
      FROM project_azure_environments WHERE project_id = ?`).get(projectId) as Record<string, string> | undefined
    if (!row) return null
    const status = row.status as EnvironmentStatus
    return { projectId, tenantId: row.tenant_id, subscriptionId: row.subscription_id, resourceGroup: row.resource_group, status, message: messages[status], checkedAt: row.checked_at }
  }
  save(projectId: string, input: EnvironmentInput, status: EnvironmentStatus, userId: string) {
    this.db.prepare(`INSERT INTO project_azure_environments (project_id, tenant_id, subscription_id, resource_group, status, checked_at, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET tenant_id = excluded.tenant_id,
      subscription_id = excluded.subscription_id, resource_group = excluded.resource_group, status = excluded.status,
      checked_at = excluded.checked_at, updated_by = excluded.updated_by`)
      .run(projectId, input.tenantId, input.subscriptionId, input.resourceGroup, status, new Date().toISOString(), userId)
  }
  remove(projectId: string) { this.db.prepare('DELETE FROM project_azure_environments WHERE project_id = ?').run(projectId) }
  close() { this.db.close() }
}

export function createAzureEnvironmentHandlers(dependencies: {
  configured: () => boolean
  identity: () => Promise<{ id: string } | null>
  role: (userId: string, projectId: string) => 'admin' | 'developer' | null
  store: () => AzureEnvironmentStore
  origin: () => string | undefined
  verify?: (input: EnvironmentInput) => Promise<EnvironmentStatus>
}) {
  const noStore = { 'Cache-Control': 'no-store' }
  const verify = dependencies.verify ?? (input => verifyEnvironment(input))
  async function authorize(request: Request, projectId: string, write: boolean) {
    if (!dependencies.configured()) return { response: NextResponse.json({ error: 'Sign-in is not configured.' }, { status: 503 }) }
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in first.' }, { status: 401 }) }
    const role = z.string().uuid().safeParse(projectId).success ? dependencies.role(user.id, projectId) : null
    if (!role) return { response: NextResponse.json({ error: 'Project not found.' }, { status: 404 }) }
    if (write) {
      if (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin()) return { response: NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 }) }
      if (role !== 'admin') return { response: NextResponse.json({ error: 'Only project admins can do this.' }, { status: 403 }) }
    }
    return { user, role }
  }
  return {
    async GET(request: Request, projectId: string) {
      const auth = await authorize(request, projectId, false)
      if (auth.response) return auth.response
      return NextResponse.json({ environment: dependencies.store().get(projectId), platform: platformIdentity(), role: auth.role }, { headers: noStore })
    },
    async PUT(request: Request, projectId: string) {
      const auth = await authorize(request, projectId, true)
      if (auth.response) return auth.response
      const body = await request.json().catch(() => null)
      const parsed = environmentInput.safeParse(body)
      if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the values and try again.' }, { status: 400 })
      const status = await verify(parsed.data)
      const store = dependencies.store()
      store.save(projectId, parsed.data, status, auth.user.id)
      return NextResponse.json({ environment: store.get(projectId), platform: platformIdentity() }, { headers: noStore })
    },
    async POST(request: Request, projectId: string) {
      const auth = await authorize(request, projectId, true)
      if (auth.response) return auth.response
      const store = dependencies.store()
      const current = store.get(projectId)
      if (!current) return NextResponse.json({ error: 'No Azure environment is linked.' }, { status: 404 })
      const input = { tenantId: current.tenantId, subscriptionId: current.subscriptionId, resourceGroup: current.resourceGroup }
      store.save(projectId, input, await verify(input), auth.user.id)
      return NextResponse.json({ environment: store.get(projectId), platform: platformIdentity() }, { headers: noStore })
    },
    async DELETE(request: Request, projectId: string) {
      const auth = await authorize(request, projectId, true)
      if (auth.response) return auth.response
      dependencies.store().remove(projectId)
      return NextResponse.json({ ok: true }, { headers: noStore })
    },
  }
}

let store: AzureEnvironmentStore | undefined
export function getAzureEnvironmentStore(): AzureEnvironmentStore {
  if (!store) store = new AzureEnvironmentStore(databasePath())
  return store
}
