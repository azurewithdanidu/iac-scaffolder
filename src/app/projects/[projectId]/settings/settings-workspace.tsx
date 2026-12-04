'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { AccessibleProject, ProjectMember } from '@/lib/project-store'
import { ProjectHeader } from '../project-header'
import { AzureEnvironmentSection } from './azure-environment'

interface Consent { provider: 'claude' | 'copilot'; includeCustomCode: boolean; grantedAt: string }
const providerNames = { claude: 'Claude', copilot: 'GitHub Copilot' }

export function SettingsWorkspace({ project }: { project: AccessibleProject }) {
  const router = useRouter()
  const [name, setName] = useState(project.name)
  const [description, setDescription] = useState(project.description)
  const [saved, setSaved] = useState({ name: project.name, description: project.description })
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [consents, setConsents] = useState<Consent[] | null>(null)
  const [consentError, setConsentError] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const endpoint = `/api/projects/${project.id}`
  const isAdmin = project.role === 'admin'
  const [members, setMembers] = useState<ProjectMember[] | null>(null)
  const [me, setMe] = useState('')
  const [memberError, setMemberError] = useState('')
  const [inviteRole, setInviteRole] = useState<'admin' | 'developer'>('developer')
  const [inviteUrl, setInviteUrl] = useState('')
  const [copied, setCopied] = useState(false)

  const loadMembers = useCallback(async () => {
    setMemberError('')
    try {
      const response = await fetch(`/api/projects/${project.id}/members`, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load members.')
      setMembers(data.members)
      setMe(data.userId)
    } catch (failure) {
      setMemberError(failure instanceof Error ? failure.message : 'Unable to load members.')
    }
  }, [project.id])
  useEffect(() => { loadMembers() }, [loadMembers])

  async function memberRequest(method: string, body: object) {
    setMemberError('')
    try {
      const response = await fetch(`/api/projects/${project.id}/members`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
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
  const dirty = name.trim() !== saved.name || description.trim() !== saved.description

  const loadConsents = useCallback(async () => {
    setConsentError('')
    try {
      const response = await fetch(`/api/ai/assistant?projectId=${project.id}`, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load AI sharing.')
      setConsents(data.consents)
    } catch (failure) {
      setConsentError(failure instanceof Error ? failure.message : 'Unable to load AI sharing.')
    }
  }, [project.id])
  useEffect(() => { loadConsents() }, [loadConsents])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, description }) })
      const data = await response.json()
      if (response.status === 401) { router.replace('/sign-in?expired=1'); return }
      if (!response.ok) throw new Error(data.error || 'Unable to save your changes.')
      setSaved({ name: data.project.name, description: data.project.description })
      setName(data.project.name)
      setDescription(data.project.description)
      setMessage('Project details saved.')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save your changes.')
    } finally {
      setBusy(false)
    }
  }

  async function stopSharing(provider: Consent['provider']) {
    setConsentError('')
    try {
      const response = await fetch('/api/ai/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'revoke', projectId: project.id, provider }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to stop sharing.')
      setConsents(data.consents)
    } catch (failure) {
      setConsentError(failure instanceof Error ? failure.message : 'Unable to stop sharing.')
    }
  }

  async function remove() {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, { method: 'DELETE' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Unable to delete the project.')
      router.replace('/projects')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to delete the project.')
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-50">
      <ProjectHeader />
      <main className="mx-auto max-w-3xl px-6 py-10">
        <Link href={`/projects/${project.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline dark:text-blue-400"><ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back to {saved.name}</Link>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">Project settings</h1>

        <section aria-labelledby="general-heading" className="mt-8 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h2 id="general-heading" className="text-lg font-semibold">General</h2>
          {!isAdmin && <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{project.name}{project.description ? `: ${project.description}` : ''}. Only admins can change these details.</p>}
          {isAdmin && <form onSubmit={save} className="mt-4 space-y-4">
            <div><label htmlFor="project-name" className="mb-1 block text-sm font-medium">Name</label><Input id="project-name" value={name} maxLength={100} required onChange={event => setName(event.target.value)} /></div>
            <div><label htmlFor="project-description" className="mb-1 block text-sm font-medium">Description</label><Input id="project-description" value={description} maxLength={300} onChange={event => setDescription(event.target.value)} /></div>
            {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
            {message && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{message}</p>}
            <Button type="submit" disabled={busy || !dirty || !name.trim()}>{busy ? 'Saving...' : 'Save changes'}</Button>
          </form>}
        </section>

        <section aria-labelledby="members-heading" className="mt-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h2 id="members-heading" className="text-lg font-semibold">Members</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Admins manage the repository and members and approve changes. Developers design infrastructure and propose changes as pull requests.</p>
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
                        if (!window.confirm(member.userId === me ? 'Leave this project?' : `Remove ${member.displayName} from this project?`)) return
                        const data = await memberRequest('DELETE', { userId: member.userId })
                        if (!data) return
                        if (member.userId === me) router.replace('/projects'); else setMembers(data.members)
                      }}>{member.userId === me ? 'Leave project' : 'Remove'}</Button>}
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

        {isAdmin && <section aria-labelledby="repository-heading" className="mt-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h2 id="repository-heading" className="text-lg font-semibold">Repository</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Connect GitHub and choose where this project’s IaC groups are stored.</p>
          <Link href={`/projects/${project.id}/repository`} className="mt-4 inline-flex h-10 items-center rounded-md border border-slate-300 px-4 text-sm font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">Manage repository</Link>
        </section>}

        <AzureEnvironmentSection projectId={project.id} isAdmin={isAdmin} />

        <section aria-labelledby="ai-heading" className="mt-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h2 id="ai-heading" className="text-lg font-semibold">AI sharing</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Providers you allowed to receive this project’s canvas design when you ask the assistant. Connect providers in your <Link href="/profile" className="font-medium text-blue-700 underline dark:text-blue-400">profile</Link>.</p>
          {consentError && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">{consentError}</p>}
          {!consents && !consentError && <p role="status" className="mt-3 text-sm text-slate-500">Loading...</p>}
          {consents && consents.length === 0 && <p className="mt-3 text-sm text-slate-500">No provider has access. The assistant asks before it shares anything.</p>}
          {consents && consents.length > 0 && (
            <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
              {consents.map(consent => (
                <li key={consent.provider} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <span><span className="font-medium">{providerNames[consent.provider]}</span><span className="block text-xs text-slate-500">Allowed {new Date(consent.grantedAt).toLocaleDateString()}{consent.includeCustomCode ? ', including custom Bicep' : ''}</span></span>
                  <Button type="button" size="sm" variant="outline" onClick={() => stopSharing(consent.provider)}>Stop sharing</Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {project.owner && <section aria-labelledby="danger-heading" className="mt-6 rounded-xl border border-red-200 bg-white p-6 dark:border-red-900 dark:bg-slate-900">
          <h2 id="danger-heading" className="text-lg font-semibold text-red-700 dark:text-red-400">Delete project</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Removes this project, its repository link and AI sharing settings from CloudBlueprint. The GitHub repository, its branches and pull requests are not changed, and nothing in Azure is touched.</p>
          <label htmlFor="delete-confirm" className="mt-4 block text-sm font-medium">Type <span className="font-mono">{saved.name}</span> to confirm</label>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <Input id="delete-confirm" className="max-w-xs" value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" />
            <Button type="button" variant="outline" disabled={busy || confirmation !== saved.name} onClick={remove} className="border-red-300 text-red-700 dark:border-red-800 dark:text-red-400">Delete project</Button>
          </div>
        </section>}
      </main>
    </div>
  )
}