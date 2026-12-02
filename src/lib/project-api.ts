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
