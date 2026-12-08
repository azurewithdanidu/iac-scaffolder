import { randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { jsonValueSchema } from '../canvas/model'
import { indexTree, maxIacFileBytes, validatePathAncestors } from '../github/api'
import { GitHubApiError, type GitHubClient } from '../github/client'
import type { GitHubConfig } from '../github/config'
import type { GitHubStore } from '../github/store'
import { decideSubmission, pullDecisionSchema, submissionList, type SubmissionEvents } from '../github/submissions'
import type { LandingZoneProject, Organization, OrganizationRole, OrganizationSummary } from '../project-store'
import { applyParameterEdits } from './parameter-edit'
import { parseModules } from '../canvas/structure'
import { isBicepSourcePath, isParameterFilePath, loadLandingZone, maxFileBytes, readText, regular } from './model'

interface LandingZoneProjects {
  organization(organizationId: string): Organization | undefined
  organizations(userId: string): OrganizationSummary[]
  organizationRole(userId: string, organizationId: string): OrganizationRole | null
  landingZone(userId: string, projectId: string): LandingZoneProject | undefined
  landingZones(userId: string): LandingZoneProject[]
  landingZoneOf(organizationId: string): { id: string; name: string } | undefined
  createLandingZoneProject(userId: string, organizationId: string, name: string): LandingZoneProject | 'forbidden' | 'exists'
  delete(userId: string, projectId: string): boolean
}

const noStore = { 'Cache-Control': 'no-store' }
const idSchema = z.string().uuid()
const linkSchema = z.object({ installationId: z.number().int().positive().safe(), repositoryId: z.number().int().positive().safe() }).strict()
const saveSchema = z.object({
  repositoryId: z.number().int().positive().safe(),
  installationId: z.number().int().positive().safe(),
  branch: z.string().min(1).max(1024),
  edits: z.array(z.object({
    path: z.string().min(1).max(1024),
    sha: z.string().regex(/^[a-f0-9]{40}$/i),
    changes: z.array(z.object({ name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/), value: jsonValueSchema }).strict()).min(1).max(100),
  }).strict()).min(1).max(20),
}).strict()

export function createLandingZoneHandlers(dependencies: {
  identity: () => Promise<{ id: string; name?: string | null } | null>
  config: () => GitHubConfig | null
  github: () => GitHubStore
  projects: () => LandingZoneProjects
  client: (token: string) => GitHubClient
  // Needs the GitHub App's ID and private key: the landing zone is used by people who did not link the repository.
  installationClient?: (installationId: number, repositoryName: string) => Promise<GitHubClient | null>
  // Told when a pull request is opened or decided, so the people involved can be notified.
  events?: SubmissionEvents
}) {
  function fail(error: unknown) {
    if (error instanceof GitHubApiError) return NextResponse.json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, { status: error.status })
    console.error('Landing zone request failed:', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json({ error: 'Unable to access GitHub. Please try again or contact your administrator.' }, { status: 502 })
  }

  // The landing zone project exists as long as the repository is linked. It is created when the repository is linked, and also here for
  // an organization that was linked before that: the owner who linked it creates it, or else the owner who asks.
  function ensureProject(organizationId: string, actingUserId: string): { id: string; name: string } | undefined {
    const projects = dependencies.projects()
    const link = dependencies.github().getLandingZoneLink(organizationId)
    if (!link) return projects.landingZoneOf(organizationId)
    let project = projects.landingZoneOf(organizationId)
    for (const userId of project ? [] : Array.from(new Set([link.userId, actingUserId]))) {
      const created = projects.createLandingZoneProject(userId, organizationId, 'Landing zone')
      if (typeof created === 'object') { project = { id: created.id, name: created.name }; break }
      if (created === 'exists') { project = projects.landingZoneOf(organizationId); break }
    }
    // The project's own repository link always follows the organization's link, including after the repository was changed.
    if (project) dependencies.github().syncLandingZoneProject(organizationId, project.id)
    return project
  }

  async function authorize(request: Request, write: boolean) {
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in first.' }, { status: 401 }) }
    const config = dependencies.config()
    if (!config) return { response: NextResponse.json({ error: 'GitHub App is not configured.', code: 'github-not-configured' }, { status: 503 }) }
    if (write && request.headers.get('origin') !== config.origin) return { response: NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 }) }
    return { user, config }
  }

  async function verifiedConnection(userId: string, config: GitHubConfig) {
    const connection = await dependencies.github().getConnection(userId, config.encryptionSecret)
    if (!connection?.accessToken) throw new GitHubApiError(409, 'Connect or reconnect GitHub to continue.', 'github-not-connected')
    const client = dependencies.client(connection.accessToken)
    if ((await client.user()).id !== connection.githubId) throw new GitHubApiError(409, 'GitHub account changed. Reconnect GitHub.', 'github-not-connected')
    return { connection, client }
  }

  // Organization level: only owners manage the link, and admins can see it.
  async function organizationAccess(request: Request, organizationId: string, write: boolean, need: 'owner' | 'admin') {
    const auth = await authorize(request, write)
    if (auth.response) return auth
    const role = idSchema.safeParse(organizationId).success ? dependencies.projects().organizationRole(auth.user.id, organizationId) : null
    if (!role) return { response: NextResponse.json({ error: 'Organization not found.' }, { status: 404 }) }
    if (role !== 'owner' && (need === 'owner' || role !== 'admin')) {
      return { response: NextResponse.json({ error: need === 'owner' ? 'Only organization owners can manage the landing zone.' : 'Only organization owners and admins can see the landing zone setup.' }, { status: 403 }) }
    }
    return { ...auth, role, organizationId }
  }

  // Project level: the landing zone project, the organization's repository and a client that acts as the GitHub App.
  async function landingZoneContext(userId: string, projectId: string, need: 'member' | 'admin') {
    const project = idSchema.safeParse(projectId).success ? dependencies.projects().landingZone(userId, projectId) : undefined
    if (!project) return { response: NextResponse.json({ error: 'Landing zone not found.' }, { status: 404 }) }
    if (need === 'admin' && project.role !== 'admin') return { response: NextResponse.json({ error: 'Only landing zone admins can do this.', code: 'admin-required' }, { status: 403 }) }
    const link = dependencies.github().getLandingZoneLink(project.organizationId)
    if (!link) return { response: NextResponse.json({ error: 'An organization owner needs to link the landing zone repository first.', code: 'landing-zone-not-linked' }, { status: 409 }) }
    const client = dependencies.installationClient ? await dependencies.installationClient(link.installationId, link.fullName.split('/')[1]) : null
    if (!client) return { response: NextResponse.json({ error: 'An administrator must add the GitHub App ID and private key before the landing zone can be used.', code: 'github-app-key-missing' }, { status: 409 }) }
    const repository = (await client.installationRepositories(link.installationId)).find(item => item.id === link.id)
    if (!repository || repository.fullName !== link.fullName) {
      return { response: NextResponse.json({ error: 'The landing zone repository is unavailable or access has been revoked.', code: 'repository-unavailable' }, { status: 403 }) }
    }
    return { project, link, client, repository, role: project.role }
  }

  return {
    // The project and repository of a landing zone for someone who may open it, or the response that says why not. The assistant uses this.
    access: (userId: string, projectId: string) => landingZoneContext(userId, projectId, 'member'),

    // Owners and admins of an organization with a linked landing zone repository always have its landing zone project, so one that is missing
    // (the repository was linked before projects were created automatically) is created now. Called wherever projects are listed.
    ensureForUser(userId: string) {
      for (const organization of dependencies.projects().organizations(userId)) {
        if (!organization.personal && (organization.role === 'owner' || organization.role === 'admin')) ensureProject(organization.id, userId)
      }
    },

    // Which landing zones the person can open. It reads only CloudBlueprint's own data, so it works before GitHub is configured.
    async list() {
      const user = await dependencies.identity()
      if (!user) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 })
      this.ensureForUser(user.id)
      return NextResponse.json({ landingZones: dependencies.projects().landingZones(user.id) }, { headers: noStore })
    },

    async organizationStatus(request: Request, organizationId: string) {
      try {
        const auth = await organizationAccess(request, organizationId, false, 'admin')
        if (auth.response) return auth.response
        const link = dependencies.github().getLandingZoneLink(organizationId)
        return NextResponse.json({
          canManage: auth.role === 'owner',
          linked: link ? { fullName: link.fullName, private: link.private, installationId: link.installationId } : null,
          project: ensureProject(organizationId, auth.user.id) ?? null,
          installationFixed: dependencies.github().installationOfOrganization(organizationId) !== null,
          installUrl: `https://github.com/apps/${auth.config.slug}/installations/new`,
        }, { headers: noStore })
      } catch (error) {
        return fail(error)
      }
    },

    async organizationRepositories(request: Request, organizationId: string) {
      try {
        const auth = await organizationAccess(request, organizationId, false, 'owner')
        if (auth.response) return auth.response
        const { client } = await verifiedConnection(auth.user.id, auth.config)
        const bound = dependencies.github().installationOfOrganization(organizationId)
        const repositories = (await client.repositories()).filter(item => bound === null || item.installationId === bound)
        return NextResponse.json({ repositories }, { headers: noStore })
      } catch (error) {
        return fail(error)
      }
    },

    async organizationLink(request: Request, organizationId: string) {
      try {
        const auth = await organizationAccess(request, organizationId, true, 'owner')
        if (auth.response) return auth.response
        let body: unknown
        try { body = await request.json() } catch { body = null }
        const parsed = linkSchema.safeParse(body)
        if (!parsed.success) return NextResponse.json({ error: 'Invalid repository selection.' }, { status: 400 })
        const store = dependencies.github()
        // The landing zone uses the organization's GitHub installation, like every project repository of the organization.
        const bound = store.installationOfOrganization(organizationId)
        if (bound !== null && bound !== parsed.data.installationId) {
          return NextResponse.json({ error: 'This organization already uses a different GitHub installation. Choose a repository from that installation.', code: 'installation-mismatch' }, { status: 409 })
        }
        const { connection, client } = await verifiedConnection(auth.user.id, auth.config)
        const repository = (await client.repositories()).find(item => item.id === parsed.data.repositoryId && item.installationId === parsed.data.installationId)
        if (!repository) return NextResponse.json({ error: 'Repository is unavailable or access has been revoked.' }, { status: 403 })
        store.linkLandingZone(organizationId, auth.user.id, connection.githubId, repository)
        store.bindInstallationOfOrganization(organizationId, repository.installationId)
        return NextResponse.json({ repository, project: ensureProject(organizationId, auth.user.id) ?? null }, { headers: noStore })
      } catch (error) {
        return fail(error)
      }
    },

    // Unlinking removes the landing zone project with its list of people. Linking again creates a new one.
    async organizationUnlink(request: Request, organizationId: string) {
      const auth = await organizationAccess(request, organizationId, true, 'owner')
      if (auth.response) return auth.response
      const project = dependencies.projects().landingZoneOf(organizationId)
      if (project && dependencies.github().openSubmissionCount(project.id) > 0) {
        return NextResponse.json({ error: 'Decide the open pull requests first, then unlink the repository.' }, { status: 409 })
      }
      if (project && !dependencies.projects().delete(auth.user.id, project.id)) return NextResponse.json({ error: 'The landing zone project could not be removed.' }, { status: 409 })
      dependencies.github().unlinkLandingZone(organizationId)
      return NextResponse.json({ unlinked: true }, { headers: noStore })
    },

    // Everything the landing zone page shows: each parameter file with its values, and the components of the templates they use.
    async read(request: Request, projectId: string) {
      try {
        const auth = await authorize(request, false)
        if (auth.response) return auth.response
        const context = await landingZoneContext(auth.user.id, projectId, 'member')
        if (context.response) return context.response
        const { fullName, id: repositoryId } = context.repository
        const model = await loadLandingZone(context.client, context.repository)
        return NextResponse.json({
          project: { id: context.project.id, name: context.project.name, role: context.role },
          repository: { fullName, branch: model.tree.branch, repositoryId, installationId: context.link.installationId },
          empty: !model.tree.head,
          truncated: model.truncated,
          templates: model.templates.map(({ path, sha, components, parameters }) => ({ path, sha, components, parameters })),
          files: model.files.map(({ entry, parsed, template, error }) => ({
            path: entry.path, sha: entry.sha, template, using: parsed?.using ?? null, error,
            params: parsed ? [
              ...Object.entries(parsed.params).map(([name, value]) => ({ name, value, editable: true, declared: (template && model.declared.get(template)?.get(name)) || null })),
              ...parsed.unsupported.map(item => ({ name: item.name, value: null, editable: false, reason: item.reason, declared: (template && model.declared.get(template)?.get(item.name)) || null })),
            ] : [],
          })),
        }, { headers: noStore })
      } catch (error) {
        return fail(error)
      }
    },

    // The modules of one Bicep file of the repository, so a local module on the page can be opened to show what it contains. Reading only.
    async source(request: Request, projectId: string) {
      try {
        const auth = await authorize(request, false)
        if (auth.response) return auth.response
        const path = new URL(request.url).searchParams.get('path') ?? ''
        if (!isBicepSourcePath(path)) return NextResponse.json({ error: 'Invalid Bicep file path.' }, { status: 400 })
        const context = await landingZoneContext(auth.user.id, projectId, 'member')
        if (context.response) return context.response
        const tree = await context.client.iacTree(context.repository.fullName)
        const index = indexTree(tree.entries)
        validatePathAncestors(index, path)
        const entry = index.get(path)
        if (!entry || !regular(entry)) return NextResponse.json({ error: `${path} was not found in the repository.` }, { status: 404 })
        if (entry.size === undefined || entry.size > maxFileBytes) return NextResponse.json({ error: `${path} is too large to show.` }, { status: 413 })
        return NextResponse.json({ path, modules: parseModules(await readText(context.client, context.repository.id, context.repository.fullName, entry)) }, { headers: noStore })
      } catch (error) {
        return fail(error)
      }
    },

    // Saves changed parameter values as one pull request. Only .bicepparam files can be named, and the server applies the changes to the
    // file on GitHub itself, so nothing but the requested values can differ.
    async save(request: Request, projectId: string) {
      try {
        const auth = await authorize(request, true)
        if (auth.response) return auth.response
        let body: unknown
        try { body = await request.json() } catch { body = null }
        const parsed = saveSchema.safeParse(body)
        if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
        if (parsed.data.edits.some(edit => !isParameterFilePath(edit.path))) {
          return NextResponse.json({ error: 'Only parameter files (.bicepparam) can be changed from the landing zone. Bicep templates are never changed here.', code: 'parameter-files-only' }, { status: 403 })
        }
        if (new Set(parsed.data.edits.map(edit => edit.path)).size !== parsed.data.edits.length) return NextResponse.json({ error: 'Each file can only be listed once.' }, { status: 400 })
        const context = await landingZoneContext(auth.user.id, projectId, 'member')
        if (context.response) return context.response
        if (context.repository.id !== parsed.data.repositoryId || context.link.installationId !== parsed.data.installationId) {
          return NextResponse.json({ error: 'The landing zone repository changed. Reload the page before saving.' }, { status: 409 })
        }
        const { fullName, id: repositoryId } = context.repository
        const tree = await context.client.iacTree(fullName, parsed.data.branch)
        if (!tree.head) return NextResponse.json({ error: 'The repository is empty. Create an initial commit on GitHub first.', code: 'repository-empty' }, { status: 409 })
        const index = indexTree(tree.entries)
        const files: Array<{ path: string; content: string }> = []
        const summary: string[] = []
        for (const edit of parsed.data.edits) {
          validatePathAncestors(index, edit.path)
          const existing = index.get(edit.path)
          if (!existing) return NextResponse.json({ error: `${edit.path} no longer exists on GitHub. Reload the page.` }, { status: 409 })
          if (!regular(existing)) throw new GitHubApiError(422, 'Symlinks and non-regular repository entries cannot be edited.')
          if (existing.sha !== edit.sha) return NextResponse.json({ error: `${edit.path} changed on GitHub since you opened it. Reload the page before saving again.` }, { status: 409 })
          if (existing.size === undefined || existing.size > maxIacFileBytes) throw new GitHubApiError(413, 'Parameter files must be no larger than 1 MiB.')
          const current = await readText(context.client, repositoryId, fullName, existing)
          const result = applyParameterEdits(current, edit.changes)
          if (!result.ok) return NextResponse.json({ error: `${edit.path}: ${result.error}` }, { status: 422 })
          if (result.text === current) continue
          files.push({ path: edit.path, content: result.text })
          summary.push(`- \`${edit.path}\`: ${edit.changes.map(change => `\`${change.name}\``).join(', ')}`)
        }
        if (!files.length) return NextResponse.json({ error: 'Nothing changed.' }, { status: 400 })
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
        const branch = `cloudblueprint/landing-zone-${stamp}-${randomBytes(2).toString('hex')}`
        const commit = await context.client.commitToNewBranch(fullName, {
          parent: tree.head, branch, files,
          message: `Update landing zone parameters: ${files.map(file => file.path).join(', ')}`.slice(0, 200),
        })
        const title = files.length === 1 ? `Update landing zone parameters in ${files[0].path}` : `Update landing zone parameters in ${files.length} files`
        const pullRequest = await context.client.createPullRequest(fullName, {
          base: tree.branch, head: branch, title,
          body: `Submitted through the CloudBlueprint landing zone by ${auth.user.name || 'a landing zone member'}. Only parameter values changed:\n\n${summary.join('\n')}\n\nReview the changes before merging. Merging does not deploy infrastructure.`,
        })
        if (!pullRequest) {
          const cleaned = await context.client.deleteBranch(fullName, branch).catch(() => false)
          return NextResponse.json({
            error: `GitHub did not allow CloudBlueprint to open the pull request, so nothing was saved.${cleaned ? '' : ` Delete the branch ${branch} in GitHub if it exists.`} An administrator needs to grant the GitHub App Pull requests: read and write.`,
            code: 'pull-request-failed',
          }, { status: 502 })
        }
        dependencies.github().recordSubmission({
          projectId, prNumber: pullRequest.number, branch, userId: auth.user.id, userName: auth.user.name || 'Landing zone member',
          groupPath: files.length === 1 ? files[0].path : `${files[0].path} and ${files.length - 1} more`,
        })
        dependencies.events?.submitted({ projectId, number: pullRequest.number, groupPath: files.length === 1 ? files[0].path : `${files[0].path} and ${files.length - 1} more`, userId: auth.user.id, userName: auth.user.name || 'A landing zone member' })
        return NextResponse.json({ branch, commit, pullRequestUrl: pullRequest.url, pullRequestNumber: pullRequest.number, files: files.map(file => file.path) }, { headers: noStore })
      } catch (error) {
        return fail(error)
      }
    },

    // Pull requests of the landing zone project: everyone with access sees them, and landing zone admins (including organization owners and admins) decide.
    async pulls(request: Request, projectId: string) {
      try {
        const auth = await authorize(request, request.method === 'POST')
        if (auth.response) return auth.response
        if (request.method === 'POST') {
          let body: unknown
          try { body = await request.json() } catch { body = null }
          const parsed = pullDecisionSchema.safeParse(body)
          if (!parsed.success || parsed.data.projectId !== projectId) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
          const context = await landingZoneContext(auth.user.id, projectId, 'admin')
          if (context.response) return context.response
          return await decideSubmission(dependencies.github(), context, { id: auth.user.id, name: auth.user.name }, parsed.data, dependencies.events)
        }
        if (request.method !== 'GET') return NextResponse.json({ error: 'Method not allowed.' }, { status: 405 })
        const context = await landingZoneContext(auth.user.id, projectId, 'member')
        if (context.response) return context.response
        return NextResponse.json(await submissionList(dependencies.github(), context, projectId, auth.user.id), { headers: noStore })
      } catch (error) {
        return fail(error)
      }
    },
  }
}
