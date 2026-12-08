import { randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { indexTree, textFromBlob, validatePathAncestors } from '../github/api'
import { GitHubApiError, type GitHubClient } from '../github/client'
import type { GitHubConfig } from '../github/config'
import type { GitHubStore } from '../github/store'
import type { SubmissionEvents } from '../github/submissions'
import type { AccessibleProject } from '../project-store'
import type { Pipeline, PipelineStore } from './store'
import { generatedMarker, getTemplate, templates, type PipelineTemplate } from './templates'

const noStore = { 'Cache-Control': 'no-store' }
const idSchema = z.string().uuid()
const guid = z.string().uuid()
const azureSchema = z.object({ tenantId: guid, subscriptionId: guid, clientId: guid }).strict()
const createSchema = z.object({ projectId: guid, templateId: z.string().max(40), config: z.record(z.unknown()) }).strict()
const updateSchema = z.object({ config: z.record(z.unknown()).optional(), azure: azureSchema.optional() }).strict()

interface Projects {
  access(userId: string, projectId: string): AccessibleProject | undefined
  listAccessible(userId: string): AccessibleProject[]
}
type RepositoryContext = { response: Response } | { response?: undefined; client: GitHubClient; repository: { fullName: string }; role: 'admin' | 'developer' }

export function createPipelineHandlers(dependencies: {
  identity: () => Promise<{ id: string; name?: string | null } | null>
  projects: () => Projects
  store: () => PipelineStore
  github: {
    config: () => GitHubConfig | null
    store: () => Pick<GitHubStore, 'getSubmission' | 'recordSubmission'>
    repository: (userId: string, projectId: string, config: GitHubConfig) => Promise<RepositoryContext>
  }
  events?: SubmissionEvents
  origin: () => string | undefined
}) {
  async function authorize(request: Request, write: boolean) {
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in first.' }, { status: 401, headers: noStore }) }
    if (write && (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin())) return { response: NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403, headers: noStore }) }
    return { user: { id: user.id, name: user.name || 'A project member' } }
  }
  const body = async (request: Request) => { try { return await request.json() } catch { return null } }
  const bad = (message: string, status = 400, extra: object = {}) => NextResponse.json({ error: message, ...extra }, { status, headers: noStore })

  // A pipeline is seen by the people of its project, and changed by the person who made it and by project admins.
  function find(userId: string, id: string, need: 'view' | 'change') {
    const pipeline = idSchema.safeParse(id).success ? dependencies.store().pipeline(id) : undefined
    const project = pipeline ? dependencies.projects().access(userId, pipeline.projectId) : undefined
    if (!pipeline || !project) return { response: bad('Pipeline not found.', 404) }
    if (need === 'change' && pipeline.createdBy !== userId && project.role !== 'admin') return { response: bad('Only the person who made this pipeline, or a project admin, can change it.', 403) }
    return { pipeline: refreshed(pipeline), project }
  }

  // The pull request decides whether the pipeline is in the repository.
  function refreshed(pipeline: Pipeline): Pipeline {
    if (pipeline.status !== 'pull-request-open' || pipeline.prNumber === null) return pipeline
    const submission = dependencies.github.store().getSubmission(pipeline.projectId, pipeline.prNumber)
    if (submission?.status === 'merged') return dependencies.store().updatePipeline(pipeline.id, { status: 'merged' }) ?? pipeline
    if (submission && submission.status !== 'open') return dependencies.store().updatePipeline(pipeline.id, { status: 'ready', prNumber: null }) ?? pipeline
    return pipeline
  }

  // What the workflow would be, or why it cannot be written yet.
  function render(pipeline: Pipeline): { template: PipelineTemplate | undefined; problems: string[]; preview: { path: string; content: string } | null } {
    const template = getTemplate(pipeline.templateId)
    if (!template) return { template, problems: ['This pipeline uses a template that no longer exists.'], preview: null }
    const parsed = template.schema.safeParse({ ...pipeline.config, tenantId: pipeline.azureTenantId ?? undefined, subscriptionId: pipeline.azureSubscriptionId ?? undefined, clientId: pipeline.azureClientId ?? undefined })
    if (!parsed.success) return { template, problems: parsed.error.issues.map(issue => `${issue.path.join('.') || 'pipeline'}: ${issue.message}`), preview: null }
    return { template, problems: [], preview: template.render(parsed.data) }
  }

  function summary(pipeline: Pipeline) {
    const request = pipeline.oidcRequestId ? dependencies.store().request(pipeline.oidcRequestId) : undefined
    return { pipeline, request: request ? { id: request.id, status: request.status, appName: request.appName, role: request.role, clientId: request.clientId, decisionNote: request.decisionNote } : null }
  }

  return {
    // The gallery.
    async templates(request: Request) {
      const auth = await authorize(request, false)
      if (auth.response) return auth.response
      return NextResponse.json({ templates: templates.map(({ id, version, title, description, roles }) => ({ id, version, title, description, roles })) }, { headers: noStore })
    },

    // Every pipeline of the projects the person can open.
    async list(request: Request) {
      const auth = await authorize(request, false)
      if (auth.response) return auth.response
      const projects = dependencies.projects().listAccessible(auth.user.id)
      const names = new Map(projects.map(project => [project.id, project.name]))
      return NextResponse.json({ pipelines: dependencies.store().pipelinesOf(projects.map(project => project.id)).map(pipeline => ({ ...summary(refreshed(pipeline)), projectName: names.get(pipeline.projectId) ?? '' })) }, { headers: noStore })
    },

    async create(request: Request) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      const parsed = createSchema.safeParse(await body(request))
      if (!parsed.success) return bad('Invalid request.')
      const project = dependencies.projects().access(auth.user.id, parsed.data.projectId)
      if (!project) return bad('Project not found.', 404)
      const template = getTemplate(parsed.data.templateId)
      if (!template) return bad('That pipeline template does not exist.', 404)
      const config = template.draftSchema.safeParse(parsed.data.config)
      if (!config.success) return bad(config.error.issues[0]?.message ?? 'Invalid pipeline settings.')
      const created = dependencies.store().createPipeline({ projectId: project.id, name: String(config.data.name), templateId: template.id, templateVersion: template.version, config: config.data, createdBy: auth.user.id, createdByName: auth.user.name })
      return NextResponse.json({ ...summary(created), problems: render(created).problems }, { status: 201, headers: noStore })
    },

    async get(request: Request, id: string) {
      const auth = await authorize(request, false)
      if (auth.response) return auth.response
      const found = find(auth.user.id, id, 'view')
      if (found.response) return found.response
      const { problems, preview } = render(found.pipeline)
      return NextResponse.json({ ...summary(found.pipeline), projectName: found.project.name, canChange: found.pipeline.createdBy === auth.user.id || found.project.role === 'admin', problems, preview }, { headers: noStore })
    },

    // Changes the settings of a draft, or records an identity the person already has.
    async update(request: Request, id: string) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      const found = find(auth.user.id, id, 'change')
      if (found.response) return found.response
      const parsed = updateSchema.safeParse(await body(request))
      if (!parsed.success) return bad('Invalid request.')
      const { pipeline } = found
      if (pipeline.status === 'waiting-for-access') return bad('This pipeline is waiting for an access request. Cancel the request to change it.', 409)
      if (pipeline.status === 'pull-request-open' || pipeline.status === 'merged') return bad('This pipeline has been saved to the repository. Make a new pipeline to change it.', 409)
      const template = getTemplate(pipeline.templateId)
      let config = pipeline.config
      if (parsed.data.config) {
        const next = template?.draftSchema.safeParse(parsed.data.config)
        if (!next?.success) return bad(next?.error.issues[0]?.message ?? 'Invalid pipeline settings.')
        config = next.data
      }
      const updated = dependencies.store().updatePipeline(id, {
        name: String(config.name ?? pipeline.name), config,
        ...(parsed.data.azure ? { azureTenantId: parsed.data.azure.tenantId, azureSubscriptionId: parsed.data.azure.subscriptionId, azureClientId: parsed.data.azure.clientId, status: 'ready' as const } : {}),
      }) as Pipeline
      const { problems, preview } = render(updated)
      return NextResponse.json({ ...summary(updated), problems, preview }, { headers: noStore })
    },

    async remove(request: Request, id: string) {
      const auth = await authorize(request, true)
      if (auth.response) return auth.response
      const found = find(auth.user.id, id, 'change')
      if (found.response) return found.response
      if (!dependencies.store().deletePipeline(id)) return bad('Only a pipeline that has not been saved to the repository can be deleted.', 409)
      return NextResponse.json({ deleted: true }, { headers: noStore })
    },

    // Saves the workflow to the repository as a pull request. It writes that one file and nothing else, and never replaces a file CloudBlueprint did not write.
    async pullRequest(request: Request, id: string) {
      try {
        const auth = await authorize(request, true)
        if (auth.response) return auth.response
        const found = find(auth.user.id, id, 'change')
        if (found.response) return found.response
        const { pipeline, project } = found
        if (pipeline.status !== 'ready') return bad(pipeline.status === 'waiting-for-access' ? 'This pipeline is waiting for its access request to be approved.' : pipeline.status === 'draft' ? 'Add the tenant, subscription and app (client) ID, or request them, first.' : 'This pipeline has already been saved to the repository.', 409)
        const { preview, problems } = render(pipeline)
        if (!preview) return bad(`The pipeline is not complete: ${problems[0]}`, 422, { problems })
        const config = dependencies.github.config()
        if (!config) return bad('GitHub App is not configured.', 503, { code: 'github-not-configured' })
        const context = await dependencies.github.repository(auth.user.id, project.id, config)
        if (context.response) return context.response
        const { client, repository } = context
        const tree = await client.iacTree(repository.fullName)
        if (!tree.head) return bad('The repository is empty. Create an initial commit on GitHub first.', 409, { code: 'repository-empty' })
        const index = indexTree(tree.entries)
        validatePathAncestors(index, preview.path)
        const existing = index.get(preview.path)
        if (existing) {
          if (existing.type !== 'blob' || (existing.mode !== '100644' && existing.mode !== '100755')) return bad('A file that is not a regular file is in the way of this workflow.', 422)
          const blob = await client.iacBlob(repository.fullName, existing.sha)
          if (!textFromBlob(blob.content).startsWith(generatedMarker)) return bad(`${preview.path} already exists and was not written by CloudBlueprint. Rename the pipeline to use another file.`, 409)
        }
        const slug = preview.path.slice(preview.path.lastIndexOf('/') + 1).replace(/^cloudblueprint-|\.yml$/g, '')
        const branch = `cloudblueprint/pipeline-${slug}-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${randomBytes(2).toString('hex')}`
        try {
          await client.commitToNewBranch(repository.fullName, { parent: tree.head, branch, message: `Add the ${pipeline.name} pipeline from CloudBlueprint`, files: [{ path: preview.path, content: preview.content }] })
        } catch (error) {
          // The repository could be read a moment ago, so a refusal to write under .github/workflows is the missing permission.
          if (error instanceof GitHubApiError && error.status === 403) {
            return bad('GitHub refused to write the workflow. The GitHub App needs the Workflows permission (read and write) as well as Contents. An organization owner can grant it in the GitHub App settings and accept the update on the installation.', 403, { code: 'workflows-permission' })
          }
          throw error
        }
        const pullRequest = await client.createPullRequest(repository.fullName, {
          base: tree.branch, head: branch, title: `Add the ${pipeline.name} pipeline`,
          body: `Added from CloudBlueprint by ${auth.user.name}.\n\nThis adds \`${preview.path}\`. Once it is merged, a change merged to \`${tree.branch}\` that touches the Bicep deploys the stack. Pull requests only build and lint, and never sign in to Azure.\n\nIt signs in as the app \`${pipeline.azureClientId}\`. Review the workflow before merging; merging does not deploy anything by itself.`,
        })
        if (!pullRequest) {
          const cleaned = await client.deleteBranch(repository.fullName, branch).catch(() => false)
          return bad(`GitHub did not allow CloudBlueprint to open the pull request, so nothing was saved.${cleaned ? '' : ` Delete the branch ${branch} in GitHub if it exists.`} The GitHub App needs Pull requests: read and write.`, 502, { code: 'pull-request-failed' })
        }
        dependencies.github.store().recordSubmission({ projectId: project.id, prNumber: pullRequest.number, branch, groupPath: preview.path, userId: auth.user.id, userName: auth.user.name })
        dependencies.events?.submitted({ projectId: project.id, number: pullRequest.number, groupPath: preview.path, userId: auth.user.id, userName: auth.user.name })
        const saved = dependencies.store().updatePipeline(id, { status: 'pull-request-open', workflowPath: preview.path, prNumber: pullRequest.number }) as Pipeline
        return NextResponse.json({ ...summary(saved), branch, pullRequestUrl: pullRequest.url, pullRequestNumber: pullRequest.number }, { headers: noStore })
      } catch (error) {
        if (error instanceof GitHubApiError) return bad(error.message, error.status, error.code ? { code: error.code } : {})
        console.error('Pipeline pull request failed:', error instanceof Error ? error.name : 'unknown')
        return bad('Unable to open the pull request. Please try again.', 502)
      }
    },
  }
}

