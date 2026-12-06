import { createHash, randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { ModuleSchema } from '../avm/schema'
import { generateBicep } from '../canvas/generate'
import { canvasPath, canvasSchema, parameterFileDirectory, parameterFilePath, serializeCanvas } from '../canvas/model'
import { GitHubApiError, GitHubClient } from './client'
import type { GitHubConfig } from './config'
import type { GitHubStore } from './store'

const linkSchema = z.object({
  projectId: z.string().uuid(),
  installationId: z.number().int().positive().safe(),
  repositoryId: z.number().int().positive().safe(),
}).strict()
const createRepositorySchema = z.object({
  projectId: z.string().uuid(),
  name: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/).refine(name => name !== '.' && name !== '..'),
}).strict()
const iacWriteSchema = z.object({
  projectId: z.string().uuid(),
  path: z.string(),
  canvas: z.unknown(),
  bicepSha: z.string().regex(/^[a-f0-9]{40}$/i).nullable(),
  canvasSha: z.string().regex(/^[a-f0-9]{40}$/i).nullable(),
  // Versions of the parameter files as the editor opened them (null = did not exist). Files listed here but no longer in the design are deleted.
  parameterShas: z.record(z.string().max(1100), z.string().regex(/^[a-f0-9]{40}$/i).nullable()).refine(value => Object.keys(value).length <= 40).optional(),
  repositoryId: z.number().int().positive().safe(),
  installationId: z.number().int().positive().safe(),
  branch: z.string().min(1).max(1024),
}).strict()
const pullDecisionSchema = z.object({
  projectId: z.string().uuid(),
  number: z.number().int().positive().safe(),
  action: z.enum(['merge', 'reject']),
  headSha: z.string().regex(/^[a-f0-9]{40}$/i).optional(),
}).strict()
const maxIacFileBytes = 1024 * 1024

function validIacPath(path: string): boolean {
  if (!path || path.length > 1024 || path.startsWith('/') || path.endsWith('/') ||
      path.includes('\\') || /[\u0000-\u001f\u007f]/.test(path)) return false
  const parts = path.split('/')
  if (!parts.length || !parts.every(part => part.length > 0 && part !== '.' && part !== '..') ||
      parts[parts.length - 1] !== 'main.bicep') return false
  try {
    parts.forEach(part => encodeURIComponent(part))
    return true
  } catch {
    return false
  }
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

function branchName(path: string): string {
  const group = path === 'main.bicep' ? 'root' : path.slice(0, -'/main.bicep'.length)
  const slug = group.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'group'
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  return `cloudblueprint/${slug}-${stamp}-${randomBytes(2).toString('hex')}`
}

function textFromBlob(content: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(content)
  } catch {
    throw new GitHubApiError(422, 'The selected main.bicep file is not valid UTF-8 text.')
  }
}

function indexTree<T extends { path: string }>(entries: T[]): Map<string, T> {
  const index = new Map<string, T>()
  for (const entry of entries) {
    if (index.has(entry.path)) throw new GitHubApiError(502, 'GitHub returned duplicate paths in the repository tree.')
    index.set(entry.path, entry)
  }
  return index
}

function validatePathAncestors(entries: Map<string, { type: string; mode: string }>, path: string) {
  const segments = path.split('/')
  for (let index = 1; index < segments.length; index++) {
    const ancestor = segments.slice(0, index).join('/')
    const entry = entries.get(ancestor)
    if (entry && (entry.type !== 'tree' || entry.mode !== '040000')) {
      throw new GitHubApiError(422, 'Repository paths cannot traverse symlinks or non-directory entries.')
    }
  }
}

export function createGitHubHandlers(dependencies: {
  identity: () => Promise<{ id: string; name?: string | null } | null>
  config: () => GitHubConfig | null
  store: () => GitHubStore
  client: (token: string) => GitHubClient
  // Present when the GitHub App's ID and private key are configured; project members then act through installation tokens.
  installationClient?: (installationId: number, repositoryName: string) => Promise<GitHubClient | null>
  // Module parameter details, so every parameter of a module is declared when a group is saved.
  schema?: (module: string, version: string) => Promise<ModuleSchema>
}) {
  function fail(error: unknown) {
    if (error instanceof GitHubApiError) return NextResponse.json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, { status: error.status })
    console.error('GitHub request failed:', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json({ error: 'Unable to access GitHub. Please try again or contact your administrator.' }, { status: 502 })
  }

  async function authorize() {
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in first.' }, { status: 401 }) }
    return { user, config: dependencies.config() }
  }

  async function verifiedConnection(userId: string, config: GitHubConfig) {
    const connection = await dependencies.store().getConnection(userId, config.encryptionSecret)
    if (!connection?.accessToken) throw new GitHubApiError(409, 'Connect or reconnect GitHub to continue.', 'github-not-connected')
    const client = dependencies.client(connection.accessToken)
    const githubUser = await client.user()
    if (githubUser.id !== connection.githubId) throw new GitHubApiError(409, 'GitHub account changed. Reconnect GitHub.', 'github-not-connected')
    return { connection, client, githubUser }
  }

  async function linkedRepository(userId: string, projectId: string, config: GitHubConfig, need: 'member' | 'admin' = 'member') {
    const store = dependencies.store()
    const role = store.projectRole(userId, projectId)
    if (!role) return { response: NextResponse.json({ error: 'Project not found.' }, { status: 404 }) }
    if (need === 'admin' && role !== 'admin') {
      return { response: NextResponse.json({ error: 'Only project admins can do this.', code: 'admin-required' }, { status: 403 }) }
    }
    const link = store.getProjectLink(projectId)
    if (!link) {
      return { response: NextResponse.json({ error: 'Link an accessible GitHub repository to this project first.', code: 'repository-not-linked' }, { status: 409 }) }
    }
    const unavailable = { response: NextResponse.json({ error: 'The linked repository is unavailable or access has been revoked.', code: 'repository-unavailable' }, { status: 403 }) }
    const appClient = dependencies.installationClient ? await dependencies.installationClient(link.installationId, link.fullName.split('/')[1]) : null
    if (appClient) {
      const client = appClient
      const repository = (await client.installationRepositories(link.installationId)).find(item => item.id === link.id)
      if (!repository || repository.fullName !== link.fullName) return unavailable
      return { client, repository, role }
    }
    if (link.userId !== userId) {
      return { response: NextResponse.json({ error: 'An administrator must add the GitHub App ID and private key before other project members can use the repository.', code: 'github-app-key-missing' }, { status: 409 }) }
    }
    const { connection, client } = await verifiedConnection(userId, config)
    if (link.githubId !== connection.githubId) {
      return { response: NextResponse.json({ error: 'Link an accessible GitHub repository to this project first.', code: 'repository-not-linked' }, { status: 409 }) }
    }
    const repositories = await client.repositories()
    const repository = repositories.find(item => item.id === link.id && item.installationId === link.installationId)
    if (!repository || repository.fullName !== link.fullName) return unavailable
    return { client, repository, role }
  }

  return {
    async status() {
      try {
        const auth = await authorize()
        if (auth.response) return auth.response
        if (!auth.config) return NextResponse.json({ configured: false, connected: false }, { headers: { 'Cache-Control': 'no-store' } })
        const installUrl = `https://github.com/apps/${auth.config.slug}/installations/new`
        const connection = await dependencies.store().getConnection(auth.user.id, auth.config.encryptionSecret)
        if (!connection?.accessToken) {
          return NextResponse.json({ configured: true, connected: false, reason: connection ? 'expired' : null, installUrl }, { headers: { 'Cache-Control': 'no-store' } })
        }
        try {
          const user = await dependencies.client(connection.accessToken).user()
          if (user.id !== connection.githubId) throw new GitHubApiError(401, 'GitHub account changed.')
          return NextResponse.json({ configured: true, connected: true, login: user.login, installUrl }, { headers: { 'Cache-Control': 'no-store' } })
        } catch (error) {
          if (error instanceof GitHubApiError && error.status === 401) {
            return NextResponse.json({ configured: true, connected: false, reason: 'revoked', installUrl }, { headers: { 'Cache-Control': 'no-store' } })
          }
          throw error
        }
      } catch (error) {
        return fail(error)
      }
    },
    async disconnect(request: Request) {
      try {
        const auth = await authorize()
        if (auth.response) return auth.response
        if (!auth.config) return NextResponse.json({ error: 'GitHub App is not configured.' }, { status: 503 })
        if (request.headers.get('origin') !== auth.config.origin) return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 })
        dependencies.store().disconnect(auth.user.id)
        return NextResponse.json({ disconnected: true }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        return fail(error)
      }
    },
    async repositories(request: Request) {
      try {
        const auth = await authorize()
        if (auth.response) return auth.response
        if (!auth.config) return NextResponse.json({ error: 'GitHub App is not configured.' }, { status: 503 })
        const projectId = new URL(request.url).searchParams.get('projectId')
        if (!projectId || !z.string().uuid().safeParse(projectId).success) return NextResponse.json({ error: 'Invalid project.' }, { status: 400 })
        const store = dependencies.store()
        const role = store.projectRole(auth.user.id, projectId)
        if (!role) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
        if (role !== 'admin') return NextResponse.json({ error: 'Only project admins can manage the repository.', code: 'admin-required' }, { status: 403 })
        const { connection, client } = await verifiedConnection(auth.user.id, auth.config)
        const bound = store.organizationInstallation(projectId)
        const repositories = (await client.repositories()).filter(item => bound === null || item.installationId === bound)
        const link = store.getLink(auth.user.id, projectId)
        const linked = link ? {
          ...link,
          accessible: link.githubId === connection.githubId && repositories.some(item => item.id === link.id && item.installationId === link.installationId),
        } : null
        return NextResponse.json({ repositories, linked }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        return fail(error)
      }
    },
    async link(request: Request) {
      try {
        const auth = await authorize()
        if (auth.response) return auth.response
        if (!auth.config) return NextResponse.json({ error: 'GitHub App is not configured.' }, { status: 503 })
        if (request.headers.get('origin') !== auth.config.origin) return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 })
        let body: unknown
        try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }) }
        const parsed = linkSchema.safeParse(body)
        if (!parsed.success) return NextResponse.json({ error: 'Invalid repository selection.' }, { status: 400 })
        const { projectId, installationId, repositoryId } = parsed.data
        const store = dependencies.store()
        const role = store.projectRole(auth.user.id, projectId)
        if (!role) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
        if (role !== 'admin') return NextResponse.json({ error: 'Only project admins can manage the repository.', code: 'admin-required' }, { status: 403 })
        const bound = store.organizationInstallation(projectId)
        if (bound !== null && bound !== installationId) {
          return NextResponse.json({ error: 'This organization already uses a different GitHub installation. Choose a repository from that installation.', code: 'installation-mismatch' }, { status: 409 })
        }
        const { connection, client } = await verifiedConnection(auth.user.id, auth.config)
        const repositories = await client.repositories()
        const repository = repositories.find(item => item.id === repositoryId && item.installationId === installationId)
        if (!repository) return NextResponse.json({ error: 'Repository is unavailable or access has been revoked.' }, { status: 403 })
        if (!store.link(auth.user.id, projectId, connection.githubId, repository)) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
        store.bindOrganizationInstallation(projectId, installationId)
        return NextResponse.json({ repository }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        return fail(error)
      }
    },
    async createRepository(request: Request) {
      try {
        const auth = await authorize()
        if (auth.response) return auth.response
        if (!auth.config) return NextResponse.json({ error: 'GitHub App is not configured.' }, { status: 503 })
        if (request.headers.get('origin') !== auth.config.origin) return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 })
        let body: unknown
        try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }) }
        const parsed = createRepositorySchema.safeParse(body)
        if (!parsed.success) return NextResponse.json({ error: 'Enter a valid repository name of up to 100 letters, numbers, periods, underscores, or hyphens.' }, { status: 400 })
        const createRole = dependencies.store().projectRole(auth.user.id, parsed.data.projectId)
        if (!createRole) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
        if (createRole !== 'admin') return NextResponse.json({ error: 'Only project admins can manage the repository.', code: 'admin-required' }, { status: 403 })
        const { client, githubUser } = await verifiedConnection(auth.user.id, auth.config)
        const repository = await client.createPersonalRepository(parsed.data.name, githubUser.login)
        return NextResponse.json({ repository }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        return fail(error)
      }
    },
    async pulls(request: Request) {
      try {
        const auth = await authorize()
        if (auth.response) return auth.response
        if (!auth.config) return NextResponse.json({ error: 'GitHub App is not configured.', code: 'github-not-configured' }, { status: 503 })
        const store = dependencies.store()
        const noCache = { 'Cache-Control': 'no-store' }

        if (request.method === 'POST') {
          if (request.headers.get('origin') !== auth.config.origin) return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 })
          let body: unknown
          try { body = await request.json() } catch { body = null }
          const parsed = pullDecisionSchema.safeParse(body)
          if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
          const { projectId, number, action, headSha } = parsed.data
          const context = await linkedRepository(auth.user.id, projectId, auth.config, 'admin')
          if (context.response) return context.response
          const submission = store.getSubmission(projectId, number)
          if (!submission) return NextResponse.json({ error: 'This pull request was not submitted through CloudBlueprint.' }, { status: 404 })
          if (submission.status !== 'open') return NextResponse.json({ error: 'This pull request has already been decided.' }, { status: 409 })
          const pull = await context.client.getPull(context.repository.fullName, number)
          if (!pull) return NextResponse.json({ error: 'The pull request no longer exists on GitHub.' }, { status: 404 })
          if (pull.state !== 'open' || pull.head.ref !== submission.branch) {
            store.decideSubmission(projectId, number, pull.merged ? 'merged' : 'closed', auth.user.id, 'GitHub')
            return NextResponse.json({ error: 'This pull request was already closed on GitHub. Reload to see its status.' }, { status: 409 })
          }
          const name = auth.user.name || 'Project admin'
          if (action === 'merge') {
            if (!headSha || headSha.toLowerCase() !== pull.head.sha.toLowerCase()) {
              return NextResponse.json({ error: 'The pull request changed after you reviewed it. Reload and review it again.' }, { status: 409 })
            }
            await context.client.mergePull(context.repository.fullName, number, pull.head.sha)
            store.decideSubmission(projectId, number, 'merged', auth.user.id, name)
          } else {
            await context.client.closePull(context.repository.fullName, number)
            store.decideSubmission(projectId, number, 'rejected', auth.user.id, name)
          }
          await context.client.deleteBranch(context.repository.fullName, submission.branch).catch(() => false)
          return NextResponse.json({ status: action === 'merge' ? 'merged' : 'rejected' }, { headers: noCache })
        }

        if (request.method !== 'GET') return NextResponse.json({ error: 'Method not allowed.' }, { status: 405 })
        const projectId = new URL(request.url).searchParams.get('projectId') ?? ''
        if (!z.string().uuid().safeParse(projectId).success) return NextResponse.json({ error: 'Invalid project.' }, { status: 400 })
        const context = await linkedRepository(auth.user.id, projectId, auth.config)
        if (context.response) return context.response
        const submissions = await Promise.all(store.listSubmissions(projectId).map(async submission => {
          const base = { ...submission, url: `https://github.com/${context.repository.fullName}/pull/${submission.number}`, headSha: null as string | null, title: null as string | null, mergeable: null as boolean | null }
          if (submission.status !== 'open') return base
          const pull = await context.client.getPull(context.repository.fullName, submission.number)
          if (!pull || pull.state === 'closed') {
            store.decideSubmission(projectId, submission.number, pull?.merged ? 'merged' : 'closed', auth.user.id, 'GitHub')
            return { ...base, status: (pull?.merged ? 'merged' : 'closed') as typeof submission.status, decidedByName: 'GitHub' }
          }
          return { ...base, url: pull.html_url, headSha: pull.head.sha, title: pull.title, mergeable: pull.mergeable_state === 'clean' || pull.mergeable_state === 'unstable' || pull.mergeable_state === 'has_hooks' }
        }))
        return NextResponse.json({ canDecide: context.role === 'admin', repository: context.repository.fullName, submissions }, { headers: noCache })
      } catch (error) {
        return fail(error)
      }
    },
    async iac(request: Request) {
      try {
        const auth = await authorize()
        if (auth.response) return auth.response
        if (!auth.config) return NextResponse.json({ error: 'GitHub App is not configured.', code: 'github-not-configured' }, { status: 503 })
        const url = new URL(request.url)

        if (request.method === 'PUT') {
          if (request.headers.get('origin') !== auth.config.origin) {
            return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 })
          }
          let body: unknown
          try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }) }
          const parsed = iacWriteSchema.safeParse(body)
          if (!parsed.success || !validIacPath(parsed.data.path)) {
            return NextResponse.json({ error: 'Provide a valid repository-relative main.bicep path and canvas design.' }, { status: 400 })
          }
          if (url.searchParams.has('projectId') || url.searchParams.has('path')) {
            return NextResponse.json({ error: 'Pass projectId and path in the request body.' }, { status: 400 })
          }
          const design = canvasSchema.safeParse(parsed.data.canvas)
          if (!design.success) return NextResponse.json({ error: 'The canvas design is not valid. Reload the group and try again.' }, { status: 400 })
          const schemas = new Map<string, ModuleSchema>()
          if (dependencies.schema && design.data.parameterSets?.length) {
            await Promise.all(design.data.resources.map(async resource => {
              try { schemas.set(`${resource.module}@${resource.version}`, await (dependencies.schema as NonNullable<typeof dependencies.schema>)(resource.module, resource.version)) } catch { /* reported by the strict generator */ }
            }))
          }
          const generated = generateBicep(design.data, dependencies.schema ? { schemaFor: resource => schemas.get(`${resource.module}@${resource.version}`), strict: true } : {})
          if (generated.issues.length) {
            return NextResponse.json({ error: `Fix the canvas before saving: ${generated.issues[0].message}`, issues: generated.issues }, { status: 422 })
          }
          const canvasContent = serializeCanvas({
            ...design.data, generatedHash: sha256(generated.content),
            ...(generated.parameterFiles.length ? { parameterHashes: Object.fromEntries(generated.parameterFiles.map(file => [file.setId, sha256(file.content)])) } : {}),
          })
          const parameterFiles = generated.parameterFiles.map(file => ({ ...file, path: parameterFilePath(parsed.data.path, file.setId) }))
          const parameterDirectory = parameterFileDirectory(parsed.data.path)
          const parameterShas = parsed.data.parameterShas ?? {}
          if (Object.keys(parameterShas).some(path => !path.startsWith(parameterDirectory) || !/^[a-z0-9][a-z0-9-]{0,39}\.bicepparam$/.test(path.slice(parameterDirectory.length)))) {
            return NextResponse.json({ error: 'The parameter file list is not valid. Reload the group and try again.' }, { status: 400 })
          }
          const removedParameterFiles = Object.keys(parameterShas).filter(path => !parameterFiles.some(file => file.path === path))
          if (Buffer.byteLength(generated.content, 'utf8') > maxIacFileBytes || Buffer.byteLength(canvasContent, 'utf8') > maxIacFileBytes ||
              parameterFiles.some(file => Buffer.byteLength(file.content, 'utf8') > maxIacFileBytes)) {
            return NextResponse.json({ error: 'IaC files must be no larger than 1 MiB.' }, { status: 413 })
          }
          const context = await linkedRepository(auth.user.id, parsed.data.projectId, auth.config)
          if (context.response) return context.response
          if (context.repository.id !== parsed.data.repositoryId || context.repository.installationId !== parsed.data.installationId) {
            return NextResponse.json({ error: 'The linked repository changed. Reload your draft before saving.' }, { status: 409 })
          }
          const designPath = canvasPath(parsed.data.path)
          const tree = await context.client.iacTree(context.repository.fullName, parsed.data.branch)
          if (!tree.head) {
            return NextResponse.json({ error: 'The repository is empty. Create an initial commit on GitHub, such as a README, then try again. Changes are only proposed through pull requests.', code: 'repository-empty' }, { status: 409 })
          }
          const index = indexTree(tree.entries)
          const checked: Array<readonly [string, string | null, boolean]> = [
            [parsed.data.path, parsed.data.bicepSha, false], [designPath, parsed.data.canvasSha, false],
            ...parameterFiles.map(file => [file.path, parameterShas[file.path] ?? null, false] as const),
            ...removedParameterFiles.map(path => [path, parameterShas[path], true] as const),
          ]
          const deletions: string[] = []
          for (const [path, expected, removal] of checked) {
            validatePathAncestors(index, path)
            const existing = index.get(path)
            if (existing && (existing.type !== 'blob' || (existing.mode !== '100644' && existing.mode !== '100755'))) {
              throw new GitHubApiError(422, 'Symlinks and non-regular repository entries cannot be edited.')
            }
            if (removal) {
              if (existing && existing.sha !== expected) return NextResponse.json({ error: `${path} changed on GitHub since you opened this group. Reload it before saving again.` }, { status: 409 })
              if (existing) deletions.push(path)
              continue
            }
            if ((expected === null && existing) || (expected !== null && (!existing || existing.sha !== expected))) {
              return NextResponse.json({ error: `${path} changed on GitHub since you opened this group. Reload it before saving again.` }, { status: 409 })
            }
          }
          const branch = branchName(parsed.data.path)
          const commit = await context.client.commitToNewBranch(context.repository.fullName, {
            parent: tree.head,
            branch,
            message: `Update ${parsed.data.path} from the CloudBlueprint canvas`,
            files: [
              { path: parsed.data.path, content: generated.content }, { path: designPath, content: canvasContent },
              ...parameterFiles.map(file => ({ path: file.path, content: file.content })),
              ...deletions.map(path => ({ path, delete: true as const })),
            ],
          })
          const pullRequest = await context.client.createPullRequest(context.repository.fullName, {
            base: tree.branch,
            head: branch,
            title: `Update ${parsed.data.path} from CloudBlueprint`,
            body: `Generated by CloudBlueprint from \`${designPath}\`, submitted by ${auth.user.name || 'a project member'}.\n\n${parameterFiles.length ? `Parameter files: ${parameterFiles.map(file => `\`${file.path}\``).join(', ')}.${deletions.length ? ` Removed: ${deletions.map(path => `\`${path}\``).join(', ')}.` : ''}\n\n` : ''}Review the Bicep changes before merging. Merging does not deploy infrastructure.`,
          })
          if (!pullRequest) {
            const cleaned = await context.client.deleteBranch(context.repository.fullName, branch).catch(() => false)
            return NextResponse.json({
              error: `GitHub did not allow CloudBlueprint to open the pull request, so nothing was saved.${cleaned ? '' : ` Delete the branch ${branch} in GitHub if it exists.`} An administrator needs to grant the GitHub App Pull requests: read and write and accept the update on the installation.`,
              code: 'pull-request-failed',
            }, { status: 502 })
          }
          dependencies.store().recordSubmission({ projectId: parsed.data.projectId, prNumber: pullRequest.number, branch, groupPath: parsed.data.path, userId: auth.user.id, userName: auth.user.name || 'Project member' })
          return NextResponse.json({ branch, commit, pullRequestUrl: pullRequest.url, pullRequestNumber: pullRequest.number }, { headers: { 'Cache-Control': 'no-store' } })
        }

        if (request.method !== 'GET') return NextResponse.json({ error: 'Method not allowed.' }, { status: 405 })
        const projectIds = url.searchParams.getAll('projectId')
        if (projectIds.length !== 1 || !z.string().uuid().safeParse(projectIds[0]).success) {
          return NextResponse.json({ error: 'Invalid project.' }, { status: 400 })
        }
        const paths = url.searchParams.getAll('path')
        if (paths.length > 1 || (paths.length === 1 && !validIacPath(paths[0]))) {
          return NextResponse.json({ error: 'Invalid repository-relative main.bicep path.' }, { status: 400 })
        }
        const context = await linkedRepository(auth.user.id, projectIds[0], auth.config)
        if (context.response) return context.response
        const tree = await context.client.iacTree(context.repository.fullName)
        const index = indexTree(tree.entries)
        if (paths.length === 0) {
          const groups = tree.entries.filter(entry => entry.path.slice(entry.path.lastIndexOf('/') + 1) === 'main.bicep').map(entry => {
            if (!validIacPath(entry.path)) throw new GitHubApiError(502, 'GitHub returned an invalid IaC file path.')
            validatePathAncestors(index, entry.path)
            if (entry.type !== 'blob' || (entry.mode !== '100644' && entry.mode !== '100755')) {
              throw new GitHubApiError(422, 'Symlinks and non-regular main.bicep entries are not supported.')
            }
            if (entry.size === undefined) throw new GitHubApiError(502, 'GitHub returned incomplete file metadata.')
            if (entry.size > maxIacFileBytes) throw new GitHubApiError(413, 'IaC files must be no larger than 1 MiB.')
            return { path: entry.path, sha: entry.sha }
          }).sort((left, right) => left.path.localeCompare(right.path))
          return NextResponse.json({
            groups, empty: !tree.head, repository: context.repository.fullName, repositoryId: context.repository.id, installationId: context.repository.installationId, branch: tree.branch,
          }, { headers: { 'Cache-Control': 'no-store' } })
        }

        const path = paths[0]
        validatePathAncestors(index, path)
        const file = index.get(path)
        if (!file) return NextResponse.json({ error: 'IaC file not found on the repository default branch.' }, { status: 404 })
        if (file.type !== 'blob' || (file.mode !== '100644' && file.mode !== '100755')) {
          throw new GitHubApiError(422, 'Symlinks and non-regular main.bicep entries cannot be read.')
        }
        if (file.size === undefined) throw new GitHubApiError(502, 'GitHub returned incomplete file metadata.')
        if (file.size > maxIacFileBytes) throw new GitHubApiError(413, 'IaC files must be no larger than 1 MiB.')
        const readText = async (entry: { sha: string; size?: number }) => {
          const blob = await context.client.iacBlob(context.repository.fullName, entry.sha)
          if (blob.sha !== entry.sha || blob.content.length !== entry.size) {
            throw new GitHubApiError(502, 'GitHub returned inconsistent file contents.')
          }
          return textFromBlob(blob.content)
        }
        const content = await readText(file)
        const designPath = canvasPath(path)
        validatePathAncestors(index, designPath)
        const designFile = index.get(designPath)
        let canvas: { sha: string; content: string } | null = null
        if (designFile) {
          if (designFile.type !== 'blob' || (designFile.mode !== '100644' && designFile.mode !== '100755')) {
            throw new GitHubApiError(422, 'The canvas file for this group is not a regular file.')
          }
          if (designFile.size === undefined || designFile.size > maxIacFileBytes) throw new GitHubApiError(413, 'Canvas files must be no larger than 1 MiB.')
          canvas = { sha: designFile.sha, content: await readText(designFile) }
        }
        const parameterDirectory = parameterFileDirectory(path)
        const managedSets = new Set<string>()
        if (canvas) {
          try {
            const saved = canvasSchema.safeParse(JSON.parse(canvas.content))
            if (saved.success) for (const set of saved.data.parameterSets ?? []) managedSets.add(parameterFilePath(path, set.id))
          } catch {
            // An unreadable canvas file is reported by the editor.
          }
        }
        const parameterFiles: Array<{ path: string; sha: string; managed: boolean; content?: string; contentHash?: string }> = []
        for (const entry of tree.entries) {
          if (entry.type !== 'blob' || (entry.mode !== '100644' && entry.mode !== '100755') || !entry.path.startsWith(parameterDirectory) ||
              !/^[a-z0-9][a-z0-9-]{0,39}\.bicepparam$/.test(entry.path.slice(parameterDirectory.length))) continue
          const managed = managedSets.has(entry.path)
          // Files CloudBlueprint does not manage are read so they can be imported; very large or numerous ones are only listed.
          if (!managed && (entry.size === undefined || entry.size > 256 * 1024 || parameterFiles.filter(file => !file.managed).length >= 20)) {
            parameterFiles.push({ path: entry.path, sha: entry.sha, managed })
            continue
          }
          if (entry.size === undefined || entry.size > maxIacFileBytes) throw new GitHubApiError(413, 'Parameter files must be no larger than 1 MiB.')
          const text = await readText(entry)
          parameterFiles.push({ path: entry.path, sha: entry.sha, managed, content: text, contentHash: sha256(text) })
        }
        return NextResponse.json({
          path, sha: file.sha, content, contentHash: sha256(content), canvas, parameterFiles,
          repositoryId: context.repository.id, installationId: context.repository.installationId, branch: tree.branch,
        }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        return fail(error)
      }
    },
  }
}
