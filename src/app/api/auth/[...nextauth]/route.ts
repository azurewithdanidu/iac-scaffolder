import NextAuth from 'next-auth'
import { NextResponse } from 'next/server'
import { getAuthOptions } from '@/lib/auth'

async function handler(request: Request, context: { params: { nextauth: string[] } }) {
  const options = getAuthOptions()
  if (!options) {
    return NextResponse.json({ error: 'Sign-in is not configured. See the Entra External ID setup instructions.' }, { status: 503 })
  }
  return NextAuth(options)(request, context)
}

export { handler as GET, handler as POST }
