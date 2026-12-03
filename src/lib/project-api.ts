import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { Project } from './project-store'

interface ProjectRepository {
  list(userId: string): Project[]
  create(userId: string, input: { name: string; description: string }): Project
}

const projectSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(300),
}).strict()

export function createProjectHandlers(dependencies: {
  configured: () => boolean
  identity: () => Promise<{ id: string } | null>
  store: () => ProjectRepository
  origin: () => string | undefined
}) {
  async function authorize() {
    if (!dependencies.configured()) {
      return { response: NextResponse.json({ error: 'Sign-in is not configured.' }, { status: 503 }) }
    }
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in to access your projects.' }, { status: 401 }) }
    return { user }
  }

  return {
    async GET() {
      try {
        const result = await authorize()
        if (result.response) return result.response
        return NextResponse.json({ projects: dependencies.store().list(result.user.id) }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        console.error('Unable to load projects:', error)
        return NextResponse.json({ error: 'Unable to load your projects. Please try again.' }, { status: 500 })
      }
    },
    async POST(request: Request) {
      try {
        const result = await authorize()
        if (result.response) return result.response
        if (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin()) {
          return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 })
        }
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return NextResponse.json({ error: 'Invalid project data.' }, { status: 400 })
        }
        const parsed = projectSchema.safeParse(body)
        if (!parsed.success) {
          return NextResponse.json({ error: 'Enter a project name of up to 100 characters and a description of up to 300 characters.' }, { status: 400 })
        }
        const project = dependencies.store().create(result.user.id, parsed.data)
        return NextResponse.json({ project }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        console.error('Unable to create project:', error)
        return NextResponse.json({ error: 'Unable to create your project. Please try again.' }, { status: 500 })
      }
    },
  }
}

const projectIdSchema = z.string().uuid()

export function createProjectItemHandlers(dependencies: {
  configured: () => boolean
  identity: () => Promise<{ id: string } | null>
  store: () => {
    update(userId: string, projectId: string, input: { name: string; description: string }): Project | undefined
    delete(userId: string, projectId: string): boolean
  }
  origin: () => string | undefined
}) {
  async function authorize(request: Request, projectId: string) {
    if (!dependencies.configured()) return { response: NextResponse.json({ error: 'Sign-in is not configured.' }, { status: 503 }) }
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in to manage your projects.' }, { status: 401 }) }
    if (!dependencies.origin() || request.headers.get('origin') !== dependencies.origin()) {
      return { response: NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 }) }
    }
    if (!projectIdSchema.safeParse(projectId).success) return { response: NextResponse.json({ error: 'Project not found.' }, { status: 404 }) }
    return { user }
  }

  return {
    async PATCH(request: Request, projectId: string) {
      try {
        const auth = await authorize(request, projectId)
        if (auth.response) return auth.response
        let body: unknown
        try { body = await request.json() } catch { body = null }
        const parsed = projectSchema.safeParse(body)
        if (!parsed.success) return NextResponse.json({ error: 'Enter a project name of up to 100 characters and a description of up to 300 characters.' }, { status: 400 })
        const project = dependencies.store().update(auth.user.id, projectId, parsed.data)
        if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
        return NextResponse.json({ project }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        console.error('Unable to update project:', error)
        return NextResponse.json({ error: 'Unable to update your project. Please try again.' }, { status: 500 })
      }
    },
    async DELETE(request: Request, projectId: string) {
      try {
        const auth = await authorize(request, projectId)
        if (auth.response) return auth.response
        if (!dependencies.store().delete(auth.user.id, projectId)) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
        return NextResponse.json({ deleted: true }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        console.error('Unable to delete project:', error)
        return NextResponse.json({ error: 'Unable to delete your project. Please try again.' }, { status: 500 })
      }
    },
  }
}
