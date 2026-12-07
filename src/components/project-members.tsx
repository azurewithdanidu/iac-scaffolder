'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import type { ProjectMember } from '@/lib/project-store'

// The people of a project, or of a landing zone (which is a project too): the list with role changes and removal, and invitation links.
// Admins change roles, remove people and invite; anyone can leave. `leaveHref` is where a person goes after leaving.
export function ProjectMembers({ projectId, isAdmin, noun = 'project', description, leaveHref }: {
  projectId: string
  isAdmin: boolean
  noun?: string
  description: string
  leaveHref: string
}) {
  const router = useRouter()
  const [members, setMembers] = useState<ProjectMember[] | null>(null)
  const [me, setMe] = useState('')
  const [memberError, setMemberError] = useState('')
  const [inviteRole, setInviteRole] = useState<'admin' | 'developer'>('developer')
  const [inviteUrl, setInviteUrl] = useState('')
  const [copied, setCopied] = useState(false)

  const loadMembers = useCallback(async () => {
    setMemberError('')
    try {
      const response = await fetch(`/api/projects/${projectId}/members`, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load members.')
      setMembers(data.members)
      setMe(data.userId)
    } catch (failure) {
      setMemberError(failure instanceof Error ? failure.message : 'Unable to load members.')
    }
  }, [projectId])
  useEffect(() => { loadMembers() }, [loadMembers])

  async function memberRequest(method: string, body: object) {
    setMemberError('')
    try {
      const response = await fetch(`/api/projects/${projectId}/members`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'The change could not be saved.')
      return data
    } catch (failure) {
      setMemberError(failure instanceof Error ? failure.message : 'The change could not be saved.')
      return null
    }
  }

  async function createInvite() {
    setInviteUrl('')
    setCopied(false)
    const data = await memberRequest('POST', { role: inviteRole })
    if (data) setInviteUrl(`${window.location.origin}${data.path}`)
  }

  return (
    <section aria-labelledby="members-heading" className="mt-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <h2 id="members-heading" className="text-lg font-semibold">Members</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{description}</p>
      {memberError && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">{memberError}</p>}
      {!members && !memberError && <p role="status" className="mt-3 text-sm text-slate-500">Loading...</p>}
      {members && (
        <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
          {members.map(member => (
            <li key={member.userId} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <span><span className="font-medium">{member.displayName}{member.userId === me ? ' (you)' : ''}</span><span className="block text-xs text-slate-500">{member.owner ? 'Owner · admin' : member.role === 'admin' ? 'Admin' : 'Developer'}</span></span>
              {!member.owner && (
                <span className="flex gap-2">
                  {isAdmin && <Button type="button" size="sm" variant="outline" onClick={async () => { const data = await memberRequest('PATCH', { userId: member.userId, role: member.role === 'admin' ? 'developer' : 'admin' }); if (data) setMembers(data.members) }}>{member.role === 'admin' ? 'Make developer' : 'Make admin'}</Button>}
                  {(isAdmin || member.userId === me) && <Button type="button" size="sm" variant="outline" onClick={async () => {
                    if (!window.confirm(member.userId === me ? `Leave this ${noun}?` : `Remove ${member.displayName} from this ${noun}?`)) return
                    const data = await memberRequest('DELETE', { userId: member.userId })
                    if (!data) return
                    if (member.userId === me) router.replace(leaveHref); else setMembers(data.members)
                  }}>{member.userId === me ? `Leave ${noun}` : 'Remove'}</Button>}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {isAdmin && (
        <div className="mt-4 rounded-lg border border-slate-200 p-4 dark:border-slate-700">
          <h3 className="text-sm font-semibold">Invite someone</h3>
          <p className="mt-1 text-xs text-slate-500">Creates a single-use link that expires in 72 hours. The person signs in, then chooses to join. Send it only to them.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Invitation role">
            {(['developer', 'admin'] as const).map(role => (
              <button key={role} type="button" aria-pressed={inviteRole === role} onClick={() => { setInviteRole(role); setInviteUrl('') }}
                className={`rounded-md border px-3 py-1.5 text-sm ${inviteRole === role ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 dark:border-slate-600'}`}>{role === 'admin' ? 'Admin' : 'Developer'}</button>
            ))}
            <Button type="button" size="sm" onClick={createInvite}>Create invite link</Button>
          </div>
          {inviteUrl && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input readOnly aria-label="Invitation link" value={inviteUrl} onFocus={event => event.currentTarget.select()} className="min-w-0 flex-1 rounded-md border border-slate-300 bg-slate-50 px-2 py-1.5 font-mono text-xs dark:border-slate-600 dark:bg-slate-950" />
              <Button type="button" size="sm" variant="outline" onClick={async () => { await navigator.clipboard.writeText(inviteUrl).catch(() => undefined); setCopied(true) }}>{copied ? 'Copied' : 'Copy'}</Button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
