import { z } from 'zod'
import type { GitHubRepository } from './store'

export type GitHubSetupCode = 'github-not-configured' | 'github-not-connected' | 'repository-not-linked' | 'repository-unavailable' | 'repository-empty' | 'github-app-key-missing' | 'github-app-permissions' | 'pull-request-failed' | 'admin-required'

export class GitHubApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly code?: GitHubSetupCode) {
    super(message)
  }
}

const userSchema = z.object({ id: z.number().int().positive().safe(), login: z.string().min(1) })
const createdRepositorySchema = z.object({
  id: z.number().int().positive().safe(),
  full_name: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  private: z.literal(true),
})
const installationsSchema = z.object({ installations: z.array(z.object({ id: z.number().int().positive().safe() })) })
const repositoriesSchema = z.object({
  repositories: z.array(z.object({
    id: z.number().int().positive().safe(),
    full_name: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
    private: z.boolean(),
  })),
})
const repositorySchema = z.object({ default_branch: z.string().min(1) })
const commitSchema = z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/i), commit: z.object({ tree: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/i) }) }) })
const treeSchema = z.object({
  truncated: z.boolean(),
  tree: z.array(z.object({
    path: z.string().min(1),
    mode: z.string(),
    type: z.string(),
    sha: z.string().regex(/^[a-f0-9]{40}$/i),
    size: z.number().int().nonnegative().optional(),
  })),
})
const blobSchema = z.object({
  sha: z.string().regex(/^[a-f0-9]{40}$/i),
  size: z.number().int().nonnegative(),
  encoding: z.literal('base64'),
  content: z.string(),
})
const updatedFileSchema = z.object({ content: z.object({ path: z.string(), sha: z.string().regex(/^[a-f0-9]{40}$/i) }) })
const shaObjectSchema = z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/i) })
const refSchema = z.object({ ref: z.string(), object: shaObjectSchema })
const pullSchema = z.object({ html_url: z.string().url().startsWith('https://github.com/'), number: z.number().int().positive() })
const pullDetailSchema = z.object({
  number: z.number().int().positive(),
  state: z.enum(['open', 'closed']),
  merged: z.boolean().optional(),
  html_url: z.string().url().startsWith('https://github.com/'),
  title: z.string(),
  mergeable_state: z.string().nullable().optional(),
  head: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/i), ref: z.string() }),
  base: z.object({ ref: z.string() }),
})
export type PullDetail = z.infer<typeof pullDetailSchema>
const emptyRepository = Symbol('empty repository')
const uncertainWriteMessage = 'GitHub did not confirm whether the file was saved. Reload the repository and check the file before retrying.'

const encodePath = (path: string) => path.split('/').map(segment => encodeURIComponent(segment)).join('/')
const repositoryPath = (fullName: string) => `/repos/${fullName.split('/').map(segment => encodeURIComponent(segment)).join('/')}`

export class GitHubClient {
  constructor(private readonly token: string, private readonly request: typeof fetch = fetch) {}

  private async get(path: string): Promise<unknown> {
    const response = await this.request(`https://api.github.com${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      cache: 'no-store',
    })
    if (!response.ok) {
      if (response.status === 401) throw new GitHubApiError(401, 'GitHub authorization has expired or been revoked. Reconnect GitHub.', 'github-not-connected')
      if (response.status === 403) throw new GitHubApiError(403, 'GitHub denied access or rate-limited the request. Check your permissions and try again.')
      throw new GitHubApiError(502, 'GitHub could not complete the request. Please try again.')
    }
    return response.json()
  }

  private async iacRequest(path: string, init?: RequestInit, allowEmptyRepository = false): Promise<unknown> {
    let response: Response
    const writing = !!init?.method && init.method !== 'GET'
    try {
      response = await this.request(`https://api.github.com${path}`, {
        ...init,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          'X-GitHub-Api-Version': '2022-11-28',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        cache: 'no-store',
      })
    } catch {
      throw new GitHubApiError(502, writing ? uncertainWriteMessage : 'GitHub could not complete the repository request. Please try again.')
    }
    if (!response.ok) {
      if (response.status === 401) throw new GitHubApiError(401, 'GitHub authorization has expired or been revoked. Reconnect GitHub.', 'github-not-connected')
      if (response.status === 403 || response.status === 404) {
        throw new GitHubApiError(403, 'The GitHub App cannot access repository contents. Grant it Contents: read to browse files and Contents: write to save changes, then update the app installation.')
      }
      if (response.status === 409 && allowEmptyRepository) {
        try {
          const error = z.object({ message: z.literal('Git Repository is empty.') }).safeParse(await response.json())
          if (error.success) return emptyRepository
        } catch {
          // A malformed error response cannot establish that the repository is empty.
        }
      }
      if (response.status === 409 || response.status === 422) {
        throw new GitHubApiError(409, 'GitHub rejected this change. The file may have changed, or branch protection may prevent edits. Reload and check repository permissions.')
      }
      throw new GitHubApiError(502, writing ? uncertainWriteMessage : 'GitHub could not complete the repository request. Please try again.')
    }
    try {
      return await response.json()
    } catch {
      throw new GitHubApiError(502, writing ? uncertainWriteMessage : 'GitHub returned an invalid repository response.')
    }
  }

  async iacTree(fullName: string, expectedBranch?: string): Promise<{ branch: string; head?: { commit: string; tree: string }; entries: z.infer<typeof treeSchema>['tree'] }> {
    const repository = repositorySchema.parse(await this.iacRequest(`${repositoryPath(fullName)}`))
    if (expectedBranch !== undefined && repository.default_branch !== expectedBranch) {
      throw new GitHubApiError(409, 'The repository default branch changed. Reload your draft before saving.')
    }
    const result = await this.iacRequest(`${repositoryPath(fullName)}/commits/${encodeURIComponent(repository.default_branch)}`, undefined, true)
    if (result === emptyRepository) return { branch: repository.default_branch, entries: [] }
    const commit = commitSchema.parse(result)
    const tree = treeSchema.parse(await this.iacRequest(`${repositoryPath(fullName)}/git/trees/${commit.commit.tree.sha}?recursive=1`))
    if (tree.truncated) throw new GitHubApiError(502, 'GitHub returned a truncated repository tree. Cannot safely list all IaC files.')
    return { branch: repository.default_branch, head: { commit: commit.sha, tree: commit.commit.tree.sha }, entries: tree.tree }
  }

  async commitToNewBranch(fullName: string, input: { parent: { commit: string; tree: string }; branch: string; message: string; files: Array<{ path: string; content: string } | { path: string; delete: true }> }): Promise<string> {
    const tree = shaObjectSchema.safeParse(await this.iacRequest(`${repositoryPath(fullName)}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ base_tree: input.parent.tree, tree: input.files.map(file => 'delete' in file ? { path: file.path, mode: '100644', type: 'blob', sha: null } : { path: file.path, mode: '100644', type: 'blob', content: file.content }) }),
    }))
    if (!tree.success) throw new GitHubApiError(502, 'GitHub did not confirm the saved files. Try again.')
    const commit = shaObjectSchema.safeParse(await this.iacRequest(`${repositoryPath(fullName)}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({ message: input.message, tree: tree.data.sha, parents: [input.parent.commit] }),
    }))
    if (!commit.success) throw new GitHubApiError(502, 'GitHub did not confirm the commit. Try again.')
    const ref = refSchema.safeParse(await this.iacRequest(`${repositoryPath(fullName)}/git/refs`, {
      method: 'POST',
      body: JSON.stringify({ ref: `refs/heads/${input.branch}`, sha: commit.data.sha }),
    }))
    if (!ref.success || ref.data.object.sha !== commit.data.sha || ref.data.ref !== `refs/heads/${input.branch}`) {
      throw new GitHubApiError(502, `GitHub did not confirm branch ${input.branch}. Check the repository branches before retrying.`)
    }
    return commit.data.sha
  }

  async createPullRequest(fullName: string, input: { base: string; head: string; title: string; body: string }): Promise<{ url: string; number: number } | null> {
    let response: Response
    try {
      response = await this.request(`https://api.github.com${repositoryPath(fullName)}/pulls`, {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: JSON.stringify(input),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        cache: 'no-store',
      })
      if (response.status !== 201) return null
      const pull = pullSchema.safeParse(await response.json())
      return pull.success ? { url: pull.data.html_url, number: pull.data.number } : null
    } catch {
      return null
    }
  }

  async iacBlob(fullName: string, sha: string): Promise<{ sha: string; content: Buffer }> {
    const blob = blobSchema.parse(await this.iacRequest(`${repositoryPath(fullName)}/git/blobs/${sha}`))
    if (blob.size > 1024 * 1024) throw new GitHubApiError(413, 'IaC files must be no larger than 1 MiB.')
    if (/[^\r\n]/.test(blob.content.replace(/[A-Za-z0-9+/=]/g, '')) ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(blob.content.replace(/[\r\n]/g, ''))) {
      throw new GitHubApiError(502, 'GitHub returned invalid file contents.')
    }
    const encodedContent = blob.content.replace(/[\r\n]/g, '')
    const content = Buffer.from(encodedContent, 'base64')
    if (content.length !== blob.size || content.toString('base64') !== encodedContent) {
      throw new GitHubApiError(502, 'GitHub returned invalid file contents.')
    }
    return { sha: blob.sha, content }
  }

  async updateIacFile(fullName: string, branch: string, path: string, content: string, sha: string | null): Promise<{ path: string; sha: string }> {
    const response = await this.iacRequest(`${repositoryPath(fullName)}/contents/${encodePath(path)}`, {
      method: 'PUT',
      body: JSON.stringify({
        message: `Update ${path}`,
        content: Buffer.from(content, 'utf8').toString('base64'),
        branch,
        ...(sha ? { sha } : {}),
      }),
    })
    const result = updatedFileSchema.safeParse(response)
    if (!result.success || result.data.content.path !== path) throw new GitHubApiError(502, uncertainWriteMessage)
    return result.data.content
  }

  private async call(method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    let response: Response
    try {
      response = await this.request(`https://api.github.com${path}`, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          'X-GitHub-Api-Version': '2022-11-28',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        cache: 'no-store',
      })
    } catch {
      throw new GitHubApiError(502, 'GitHub could not be reached. Check the repository on GitHub before retrying.')
    }
    if (response.status === 401) throw new GitHubApiError(401, 'GitHub authorization has expired or been revoked. Reconnect GitHub.', 'github-not-connected')
    return { status: response.status, body: await response.json().catch(() => null) }
  }

  async deleteBranch(fullName: string, branch: string): Promise<boolean> {
    const result = await this.call('DELETE', `${repositoryPath(fullName)}/git/refs/heads/${encodePath(branch)}`)
    return result.status === 204
  }

  async getPull(fullName: string, number: number): Promise<PullDetail | null> {
    const result = await this.call('GET', `${repositoryPath(fullName)}/pulls/${number}`)
    if (result.status === 404) return null
    const pull = pullDetailSchema.safeParse(result.body)
    if (result.status !== 200 || !pull.success) throw new GitHubApiError(502, 'GitHub could not load the pull request. Try again.')
    return pull.data
  }

  async mergePull(fullName: string, number: number, expectedHeadSha: string): Promise<void> {
    const result = await this.call('PUT', `${repositoryPath(fullName)}/pulls/${number}/merge`, { sha: expectedHeadSha, merge_method: 'squash' })
    if (result.status === 200) return
    if (result.status === 403 || result.status === 404) throw new GitHubApiError(403, 'The GitHub App cannot merge pull requests. Grant it Pull requests and Contents: read and write.', 'github-app-permissions')
    if (result.status === 405 || result.status === 409 || result.status === 422) {
      throw new GitHubApiError(409, 'GitHub could not merge this pull request. It may have changed after you reviewed it, have conflicts, or be blocked by branch protection. Reload and check it on GitHub.')
    }
    throw new GitHubApiError(502, 'GitHub did not confirm the merge. Check the pull request on GitHub before retrying.')
  }

  async closePull(fullName: string, number: number): Promise<void> {
    const result = await this.call('PATCH', `${repositoryPath(fullName)}/pulls/${number}`, { state: 'closed' })
    if (result.status === 403 || result.status === 404) throw new GitHubApiError(403, 'The GitHub App cannot close pull requests. Grant it Pull requests: read and write.', 'github-app-permissions')
    if (result.status !== 200) throw new GitHubApiError(502, 'GitHub did not confirm the pull request was closed. Check it on GitHub.')
  }

  async installationRepositories(installationId: number): Promise<GitHubRepository[]> {
    const repositories: GitHubRepository[] = []
    for (let page = 1; ; page++) {
      const data = repositoriesSchema.parse(await this.get(`/installation/repositories?per_page=100&page=${page}`))
      repositories.push(...data.repositories.map(item => ({ id: item.id, installationId, fullName: item.full_name, private: item.private })))
      if (data.repositories.length < 100) break
    }
    return repositories
  }

  async user() {
    return userSchema.parse(await this.get('/user'))
  }

  async createPersonalRepository(name: string, login: string) {
    let response: Response
    try {
      response = await this.request('https://api.github.com/user/repos', {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: JSON.stringify({ name, private: true, auto_init: false }),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        cache: 'no-store',
      })
    } catch {
      throw new GitHubApiError(502, 'GitHub did not confirm repository creation. Check GitHub before retrying.')
    }
    if (response.status === 401) throw new GitHubApiError(401, 'GitHub authorization has expired or been revoked. Reconnect GitHub.', 'github-not-connected')
    if (response.status === 403) throw new GitHubApiError(403, 'GitHub denied repository creation. Check the app permissions and your account access.')
    if (response.status === 422) throw new GitHubApiError(422, 'GitHub rejected the repository name or it already exists.')
    if (response.status !== 201) throw new GitHubApiError(502, 'GitHub did not confirm repository creation. Check GitHub before retrying.')
    try {
      const repository = createdRepositorySchema.parse(await response.json())
      if (repository.full_name.split('/')[0].toLowerCase() !== login.toLowerCase()) throw new Error('Unexpected repository owner')
      return { id: repository.id, fullName: repository.full_name }
    } catch {
      throw new GitHubApiError(502, 'GitHub returned unexpected repository details. Check the repository and its visibility on GitHub before retrying.')
    }
  }

  async repositories(): Promise<GitHubRepository[]> {
    const installations: number[] = []
    for (let page = 1; ; page++) {
      const data = installationsSchema.parse(await this.get(`/user/installations?per_page=100&page=${page}`))
      installations.push(...data.installations.map(item => item.id))
      if (data.installations.length < 100) break
    }
    const repositories: GitHubRepository[] = []
    for (const installationId of installations) {
      for (let page = 1; ; page++) {
        const data = repositoriesSchema.parse(await this.get(`/user/installations/${installationId}/repositories?per_page=100&page=${page}`))
        repositories.push(...data.repositories.map(item => ({
          id: item.id,
          installationId,
          fullName: item.full_name,
          private: item.private,
        })))
        if (data.repositories.length < 100) break
      }
    }
    return repositories
  }
}
