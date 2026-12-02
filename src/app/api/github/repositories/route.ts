import { githubHandlers } from '@/lib/github/handlers'

export const dynamic = 'force-dynamic'
export const GET = githubHandlers.repositories
export const POST = githubHandlers.link
