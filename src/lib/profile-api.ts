import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { UserProfile } from './profile-store'

interface Identity {
  id: string
  name?: string | null
}

interface ProfileRepository {
  getOrCreate(userId: string, defaultName: string): UserProfile
  update(userId: string, profile: UserProfile): UserProfile
}

const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(100),
  preferredRegion: z.string().trim().max(40).regex(/^[a-z0-9]*$/, 'Use an Azure region code, such as eastus.'),
}).strict()

export function createProfileHandlers(dependencies: {
  configured: () => boolean
  identity: () => Promise<Identity | null>
  store: () => ProfileRepository
  origin: () => string | undefined
}) {
  async function authorize() {
    if (!dependencies.configured()) {
      return { response: NextResponse.json({ error: 'Sign-in is not configured. See the Entra External ID setup instructions.' }, { status: 503 }) }
    }
    const user = await dependencies.identity()
    if (!user) return { response: NextResponse.json({ error: 'Please sign in to access your profile.' }, { status: 401 }) }
    return { user }
  }

  return {
    async GET() {
      try {
        const result = await authorize()
        if (result.response) return result.response
        const profile = dependencies.store().getOrCreate(result.user.id, (result.user.name || '').slice(0, 100))
        return NextResponse.json({ profile }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        console.error('Unable to load profile:', error)
        return NextResponse.json({ error: 'Unable to load your profile. Please try again.' }, { status: 500 })
      }
    },
    async PUT(request: Request) {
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
          return NextResponse.json({ error: 'Invalid profile data.' }, { status: 400 })
        }
        const parsed = profileSchema.safeParse(body)
        if (!parsed.success) {
          return NextResponse.json({ error: 'Enter a display name and a valid Azure region code.' }, { status: 400 })
        }
        const profile = dependencies.store().update(result.user.id, parsed.data)
        return NextResponse.json({ profile }, { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        console.error('Unable to save profile:', error)
        return NextResponse.json({ error: 'Unable to save your profile. Please try again.' }, { status: 500 })
      }
    },
  }
}
