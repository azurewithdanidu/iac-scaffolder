import { NextResponse } from 'next/server'

const buckets = new Map<string, number[]>()

// In-memory sliding window; suited to the single-instance hosting this app uses today.
export function allow(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const recent = (buckets.get(key) ?? []).filter(time => now - time < windowMs)
  if (recent.length >= limit) { buckets.set(key, recent); return false }
  recent.push(now)
  buckets.set(key, recent)
  if (buckets.size > 5000) for (const [name, times] of Array.from(buckets)) if (!times.some(time => now - time < windowMs)) buckets.delete(name)
  return true
}

export function rateLimited<Args extends unknown[]>(
  name: string, limit: number, windowMs: number,
  identity: () => Promise<{ id: string } | null>,
  handler: (request: Request, ...args: Args) => Promise<Response>,
) {
  return async (request: Request, ...args: Args): Promise<Response> => {
    const user = await identity()
    if (user && !allow(`${name}:${user.id}`, limit, windowMs)) {
      return NextResponse.json({ error: 'Too many requests. Wait a moment and try again.' }, { status: 429, headers: { 'Retry-After': String(Math.ceil(windowMs / 1000)) } })
    }
    return handler(request, ...args)
  }
}
