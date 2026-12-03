import { NextResponse } from 'next/server'
import { AvmError, type AvmCatalog } from './catalog'

export function createAvmHandler(dependencies: { identity: () => Promise<{ id: string } | null>; catalog: () => AvmCatalog }) {
  return async function GET(request: Request) {
    try {
      if (!await dependencies.identity()) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401 })
      const url = new URL(request.url)
      const view = url.searchParams.get('view')
      const modulePath = url.searchParams.get('module') ?? ''
      const version = url.searchParams.get('version') ?? ''
      const catalog = dependencies.catalog()
      if (view === 'catalog') return NextResponse.json({ modules: await catalog.catalog() }, { headers: { 'Cache-Control': 'no-store' } })
      if (view === 'versions') return NextResponse.json({ versions: await catalog.versions(modulePath) }, { headers: { 'Cache-Control': 'no-store' } })
      if (view === 'schema') return NextResponse.json({ schema: await catalog.schema(modulePath, version) }, { headers: { 'Cache-Control': 'private, max-age=86400' } })
      return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
    } catch (error) {
      if (error instanceof AvmError) return NextResponse.json({ error: error.message }, { status: error.status })
      console.error('AVM catalog request failed:', error instanceof Error ? error.name : 'unknown')
      return NextResponse.json({ error: 'Unable to load Azure Verified Modules. Try again shortly.' }, { status: 502 })
    }
  }
}
