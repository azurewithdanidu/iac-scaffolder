import { NextResponse } from 'next/server'
import { z } from 'zod'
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
  content: z.string(),
  sha: z.string().regex(/^[a-f0-9]{40}$/i).nullable(),
  repositoryId: z.number().int().positive().safe(),
  installationId: z.number().int().positive().safe(),
  branch: z.string().min(1).max(1024),
}).strict()
const maxIacFileBytes = 1024 * 1024
const shaSchema = z.string().regex(/^[a-f0-9]{40}$/i)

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
  identity: () => Promise<{ id: string } | null>
  config: () => GitHubConfig | null
  store: () => GitHubStore
  client: (token: string) => GitHubClient
}) {
  function fail(error: unknown) {
    if (error instanceof GitHubApiError) return NextResponse.json({ error: error.message }, { status: error.status })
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
    if (!connection?.accessToken) throw new GitHubApiError(409, 'Connect or reconnect GitHub to continue.')
    const client = dependencies.client(connection.accessToken)
    const githubUser = await client.user()
    if (githubUser.id !== connection.githubId) throw new GitHubApiError(409, 'GitHub account changed. Reconnect GitHub.')
    return { connection, client, githubUser }
  }

  async function linkedRepository(userId: string, projectId: string, config: GitHubConfig) {
    const store = dependencies.store()
    if (!store.projectExists(userId, projectId)) {
      return { response: NextResponse.json({ error: 'Project not found.' }, { status: 404 }) }
    }
    const { connection, client } = await verifiedConnection(userId, config)
    const link = store.getLink(userId, projectId)
    if (!link || link.githubId !== connection.githubId) {
      return { response: NextResponse.json({ error: 'Link an accessible GitHub repository to this project first.' }, { status: 409 }) }
    }
    const repositories = await client.repositories()
    const repository = repositories.find(item => item.id === link.id && item.installationId === link.installationId)
    if (!repository || repository.fullName !== link.fullName) {
      return { response: NextResponse.json({ error: 'The linked repository is unavailable or access has been revoked.' }, { status: 403 }) }
    }
    return { client, repository }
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
        if (!store.projectExists(auth.user.id, projectId)) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
        const { connection, client } = await verifiedConnection(auth.user.id, auth.config)
        const repositories = await client.repositories()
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
        if (!store.projectExists(auth.user.id, projectId)) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
        const { connection, client } = await verifiedConnection(auth.user.id, auth.config)
        const repositories = await client.repositories()
        const repository = repositories.find(item => item.id === repositoryId && item.installationId === installationId)
        if (!repository) return NextResponse.json({ error: 'Repository is unavailable or access has been revoked.' }, { status: 403 })
        if (!store.link(auth.user.id, projectId, connection.githubId, repository)) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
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
        if (!dependencies.store().projectExists(auth.user.id, parsed.data.projectId)) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
        const { client, githubUser } = await verifiedConnection(auth.user.id, auth.config)
        const repository = await client.createPersonalRepository(parsed.data.name, githubUser.login)
        return NextResponse.json({ repository }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        return fail(error)
      }
    },
    async iac(request: Request) {
      try {
        const auth = await authorize()
        if (auth.response) return auth.response
        if (!auth.config) return NextResponse.json({ error: 'GitHub App is not configured.' }, { status: 503 })
        const url = new URL(request.url)

        if (request.method === 'PUT') {
          if (request.headers.get('origin') !== auth.config.origin) {
            return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 })
          }
          let body: unknown
          try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }) }
          const parsed = iacWriteSchema.safeParse(body)
          if (!parsed.success || !validIacPath(parsed.data.path)) {
            return NextResponse.json({ error: 'Provide a valid repository-relative main.bicep path and file content.' }, { status: 400 })
          }
          if (url.searchParams.has('projectId') || url.searchParams.has('path')) {
            return NextResponse.json({ error: 'Pass projectId and path in the request body.' }, { status: 400 })
          }
          if (Buffer.byteLength(parsed.data.content, 'utf8') > maxIacFileBytes) {
            return NextResponse.json({ error: 'IaC files must be no larger than 1 MiB.' }, { status: 413 })
          }
          const context = await linkedRepository(auth.user.id, parsed.data.projectId, auth.config)
          if (context.response) return context.response
          if (context.repository.id !== parsed.data.repositoryId || context.repository.installationId !== parsed.data.installationId) {
            return NextResponse.json({ error: 'The linked repository changed. Reload your draft before saving.' }, { status: 409 })
          }
          const tree = await context.client.iacTree(context.repository.fullName, parsed.data.branch)
          const index = indexTree(tree.entries)
          validatePathAncestors(index, parsed.data.path)
          const existing = index.get(parsed.data.path)
          if (existing && (existing.type !== 'blob' || (existing.mode !== '100644' && existing.mode !== '100755'))) {
            throw new GitHubApiError(422, 'Symlinks and non-regular repository entries cannot be edited.')
          }
          if (existing && (existing.size === undefined || existing.size > maxIacFileBytes)) {
            throw new GitHubApiError(existing.size === undefined ? 502 : 413,
              existing.size === undefined ? 'GitHub returned incomplete file metadata.' : 'IaC files must be no larger than 1 MiB.')
          }
          if (parsed.data.sha === null && existing) {
            return NextResponse.json({ error: 'This file already exists. Reload it before making changes.' }, { status: 409 })
          }
          if (parsed.data.sha !== null && (!existing || !shaSchema.safeParse(existing.sha).success || existing.sha !== parsed.data.sha)) {
            return NextResponse.json({ error: 'This file changed on GitHub. Reload it before saving again.' }, { status: 409 })
          }
          const saved = await context.client.updateIacFile(
            context.repository.fullName, tree.branch, parsed.data.path, parsed.data.content, parsed.data.sha,
          )
          return NextResponse.json(saved, { headers: { 'Cache-Control': 'no-store' } })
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
            groups, repositoryId: context.repository.id, installationId: context.repository.installationId, branch: tree.branch,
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
        const blob = await context.client.iacBlob(context.repository.fullName, file.sha)
        if (blob.sha !== file.sha || blob.content.length !== file.size) {
          throw new GitHubApiError(502, 'GitHub returned inconsistent file contents.')
        }
        return NextResponse.json({
          path, sha: file.sha, content: textFromBlob(blob.content),
          repositoryId: context.repository.id, installationId: context.repository.installationId, branch: tree.branch,
        }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        return fail(error)
      }
    },
  }
}
