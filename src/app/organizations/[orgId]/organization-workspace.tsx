'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Organization, OrganizationMember, OrganizationRole } from '@/lib/project-store'
import { AppShell } from '@/components/app-shell'
import { LandingZoneSection } from './landing-zone-section'

const roleNames: Record<OrganizationRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' }
const card = 'mt-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900'

export function OrganizationWorkspace({ organization, role }: { organization: Organization; role: OrganizationRole }) {
  const router = useRouter()
  const endpoint = `/api/organizations/${organization.id}`
  const isAdmin = role === 'owner' || role === 'admin'
  const [name, setName] = useState(organization.name)
  const [members, setMembers] = useState<OrganizationMember[] | null>(null)
  const ownerCount = (members ?? []).filter(member => member.role === 'owner').length
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([])
  const [me, setMe] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [inviteRole, setInviteRole] = useState<'owner' | 'admin' | 'member'>('member')
  const [inviteUrl, setInviteUrl] = useState('')

  const load = useCallback(async () => {
    try {
      const response = await fetch(endpoint, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load the organization.')
      setMembers(data.members)
      setProjects(data.projects)
      setMe(data.userId)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to load the organization.')
    }
  }, [endpoint])
  useEffect(() => { load() }, [load])

  async function request(url: string, method: string, body?: object) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'The request failed.')
      return data
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The request failed.')
      return null
    } finally {
      setBusy(false)
    }
  }

  async function rename(event: React.FormEvent) {
    event.preventDefault()
    if (await request(endpoint, 'PATCH', { name })) setMessage('Organization renamed.')
  }

  async function invite() {
    const data = await request(`${endpoint}/members`, 'POST', { role: inviteRole })
    if (data) setInviteUrl(`${window.location.origin}${data.path}`)
  }

  async function memberAction(method: 'PATCH' | 'DELETE', body: object) {
    const data = await request(`${endpoint}/members`, method, body)
    if (data) setMembers(data.members)
    return !!data
  }

  async function remove() {
    if (!window.confirm('Delete this organization? This cannot be undone.')) return
    if (await request(endpoint, 'DELETE')) router.replace('/projects')
  }

  return (
    <AppShell>
      <main className="max-w-4xl px-6 py-8 lg:px-8">
        <Link href="/projects" className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline dark:text-blue-400"><ArrowLeft aria-hidden="true" className="h-4 w-4" /> Projects</Link>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">{organization.name}</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          {organization.personal ? 'Your personal workspace. ' : ''}You are {role === 'member' ? 'a member' : `the ${roleNames[role].toLowerCase()}`}.
          {role === 'member' ? ' You can open projects you have been added to.' : ' Organization admins can open and manage every project here.'}
        </p>
        {error && <p role="alert" className="mt-4 text-sm text-red-700 dark:text-red-300">{error}</p>}
        {message && <p role="status" className="mt-4 text-sm text-green-700 dark:text-green-400">{message}</p>}

        {isAdmin && (
          <section aria-labelledby="org-general" className={card}>
            <h2 id="org-general" className="text-lg font-semibold">General</h2>
            <form onSubmit={rename} className="mt-4 flex max-w-md gap-2">
              <label htmlFor="org-name" className="sr-only">Organization name</label>
              <Input id="org-name" value={name} onChange={event => setName(event.target.value)} maxLength={100} required />
              <Button type="submit" disabled={busy || name.trim() === organization.name}>Save</Button>
            </form>
          </section>
        )}

        {isAdmin && (
          <section aria-labelledby="org-projects" className={card}>
            <h2 id="org-projects" className="text-lg font-semibold">Projects</h2>
            {projects.length === 0 ? <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">No projects yet. Create one from the Projects page.</p> : (
              <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                {projects.map(project => <li key={project.id} className="py-2"><Link href={`/projects/${project.id}`} className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-400">{project.name}</Link></li>)}
              </ul>
            )}
          </section>
        )}

        {isAdmin && !organization.personal && <LandingZoneSection organizationId={organization.id} />}

        <section aria-labelledby="org-members" className={card}>
          <h2 id="org-members" className="text-lg font-semibold">People</h2>
          {!members && <p role="status" className="mt-3 text-sm text-slate-500">Loading…</p>}
          {members && (
            <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
              {members.map(member => (
                <li key={member.userId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="text-sm font-medium">{member.displayName}{member.userId === me ? ' (you)' : ''}</p>
                    <p className="text-xs text-slate-500">{roleNames[member.role]}</p>
                  </div>
                  <div className="flex gap-2">
                    {role === 'owner' && member.role !== 'owner' && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => memberAction('PATCH', { userId: member.userId, role: 'owner' })}>Make owner</Button>
                    )}
                    {role === 'owner' && member.role === 'owner' && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => memberAction('PATCH', { userId: member.userId, role: 'admin' })}>{member.userId === me ? 'Step back to admin' : 'Make admin'}</Button>
                    )}
                    {isAdmin && member.role !== 'owner' && member.userId !== me && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => memberAction('PATCH', { userId: member.userId, role: member.role === 'admin' ? 'member' : 'admin' })}>
                        {member.role === 'admin' ? 'Make member' : 'Make admin'}
                      </Button>
                    )}
                    {(member.role !== 'owner' ? (isAdmin || member.userId === me) : role === 'owner' && ownerCount > 1) && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={async () => { if (await memberAction('DELETE', { userId: member.userId }) && member.userId === me) router.replace('/projects') }}>
                        {member.userId === me ? 'Leave' : 'Remove'}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {isAdmin && (
            <div className="mt-5 border-t border-slate-200 pt-5 dark:border-slate-800">
              <h3 className="text-sm font-semibold">Invite someone</h3>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <label htmlFor="invite-role" className="sr-only">Role</label>
                <select id="invite-role" value={inviteRole} onChange={event => setInviteRole(event.target.value as 'owner' | 'admin' | 'member')}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-950">
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                  {role === 'owner' && <option value="owner">Owner</option>}
                </select>
                <Button size="sm" disabled={busy} onClick={invite}>Create invite link</Button>
              </div>
              <p className="mt-2 text-xs text-slate-500">Admins can open and manage every project and invite others. Members see only projects they are added to, and can create their own. The link works once and expires in 72 hours.</p>
              {inviteUrl && <p className="mt-3 break-all rounded-md bg-slate-100 p-3 font-mono text-xs dark:bg-slate-800">{inviteUrl}</p>}
            </div>
          )}
        </section>

        {role === 'owner' && !organization.personal && (
          <section aria-labelledby="org-danger" className="mt-6 rounded-xl border border-red-200 bg-white p-6 dark:border-red-900 dark:bg-slate-900">
            <h2 id="org-danger" className="text-lg font-semibold text-red-700 dark:text-red-400">Delete organization</h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Only possible when the organization has no projects.</p>
            <Button className="mt-4" variant="outline" disabled={busy} onClick={remove}>Delete organization</Button>
          </section>
        )}
      </main>
    </AppShell>
  )
}
