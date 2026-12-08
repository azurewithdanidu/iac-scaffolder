'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Boxes } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function JoinWorkspace({ token }: { token: string }) {
  const router = useRouter()
  const [invite, setInvite] = useState<({ kind: 'project'; projectName: string; role: 'admin' | 'developer' } | { kind: 'organization'; organizationName: string; role: 'owner' | 'admin' | 'member' }) | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    fetch(`/api/projects/join?token=${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(async response => {
        const data = await response.json()
        if (!active) return
        if (response.status === 401) { router.replace(`/sign-in?next=${encodeURIComponent(`/join/${token}`)}`); return }
        if (!response.ok) throw new Error(data.error || 'This invitation is invalid, expired or already used.')
        setInvite(data)
      })
      .catch(failure => { if (active) setError(failure instanceof Error ? failure.message : 'Unable to check this invitation.') })
    return () => { active = false }
  }, [token, router])

  async function accept() {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/projects/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to join the project.')
      router.replace(data.projectId ? `/projects/${data.projectId}` : '/projects')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to join.')
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-6 py-12 dark:bg-slate-950">
      <div className="w-full max-w-md">
        <Link href="/projects" className="mb-8 inline-flex items-center gap-2 font-semibold text-slate-900 dark:text-white"><Boxes aria-hidden="true" className="h-6 w-6 text-blue-600 dark:text-blue-400" /> CloudBlueprint</Link>
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">{invite?.kind === 'organization' ? 'Join an organization' : 'Join a project'}</h1>
          {!invite && !error && <p role="status" className="mt-4 text-sm text-slate-500">Checking your invitation...</p>}
          {invite && (
            invite.kind === 'organization' ? (
              <>
                <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">You were invited to <strong>{invite.organizationName}</strong> as {invite.role === 'owner' ? 'an owner. Owners do everything admins do, decide pipeline access requests, manage the landing zone and can delete the organization.' : invite.role === 'admin' ? 'an admin. Admins manage people and can open every project in the organization.' : 'a member. You will see the projects you are added to.'}</p>
                <Button className="mt-6 w-full" onClick={accept} disabled={busy}>{busy ? 'Joining...' : 'Join organization'}</Button>
              </>
            ) : (
            <>
              <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">You were invited to <strong>{invite.projectName}</strong> as {invite.role === 'admin' ? 'an admin. Admins manage the repository and members, and approve changes.' : 'a developer. You can design infrastructure and propose changes. An admin approves them before they are merged.'}</p>
              <Button className="mt-6 w-full" onClick={accept} disabled={busy}>{busy ? 'Joining...' : 'Join project'}</Button>
            </>
            )
          )}
          {error && <p role="alert" className="mt-4 text-sm text-red-700 dark:text-red-400">{error}</p>}
          {error && <Link href="/projects" className="mt-4 inline-block text-sm font-medium text-blue-700 hover:underline dark:text-blue-400">Go to your projects</Link>}
        </div>
      </div>
    </main>
  )
}
