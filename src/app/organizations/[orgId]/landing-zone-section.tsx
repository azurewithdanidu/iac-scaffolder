'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Status {
  canManage: boolean
  linked: { fullName: string; private: boolean; installationId: number } | null
  project: { id: string; name: string } | null
  installationFixed: boolean
  installUrl: string
}
interface Repository { id: number; installationId: number; fullName: string; private: boolean }

const card = 'mt-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900'

// The organization's landing zone: one central repository, and one project that decides who can use it.
// This is separate from the repositories of the organization's projects.
export function LandingZoneSection({ organizationId }: { organizationId: string }) {
  const endpoint = `/api/organizations/${organizationId}/landing-zone`
  const [status, setStatus] = useState<Status | null>(null)
  const [repositories, setRepositories] = useState<Repository[] | null>(null)
  const [choice, setChoice] = useState('')
  const [name, setName] = useState('Landing zone')
  const [error, setError] = useState('')
  const [needsGitHub, setNeedsGitHub] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await fetch(endpoint, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load the landing zone.')
      setStatus(data)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to load the landing zone.')
    }
  }, [endpoint])
  useEffect(() => { load() }, [load])

  async function request(url: string, method: string, body?: object) {
    setBusy(true)
    setError('')
    setNeedsGitHub(false)
    try {
      const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      const data = await response.json()
      if (!response.ok) {
        if (data.code === 'github-not-connected') setNeedsGitHub(true)
        throw new Error(data.error || 'The request failed.')
      }
      return data
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The request failed.')
      return null
    } finally {
      setBusy(false)
    }
  }

  async function chooseRepository() {
    const data = await request(`${endpoint}/repositories`, 'GET')
    if (data) { setRepositories(data.repositories); setChoice(data.repositories[0] ? `${data.repositories[0].installationId}:${data.repositories[0].id}` : '') }
  }

  async function link() {
    const [installationId, repositoryId] = choice.split(':').map(Number)
    if (await request(endpoint, 'PUT', { installationId, repositoryId })) { setRepositories(null); await load() }
  }

  if (!status) return error ? <p role="alert" className="mt-6 text-sm text-red-700 dark:text-red-300">{error}</p> : null
  const owner = status.canManage

  return (
    <section aria-labelledby="org-landing-zone" className={card}>
      <h2 id="org-landing-zone" className="text-lg font-semibold">Landing zone</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
        The organization’s central landing zone repository. It is separate from the repositories of individual projects. People you add to the landing zone can propose changes to its parameter files; they cannot change its Bicep templates.
      </p>
      {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}{needsGitHub && <> <Link href="/profile" className="font-medium underline">Connect GitHub on your profile</Link>, then return here.</>}</p>}

      <h3 className="mt-5 text-sm font-semibold">Repository</h3>
      {status.linked ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm"><span className="font-mono">{status.linked.fullName}</span> <span className="text-xs text-slate-500">{status.linked.private ? 'private' : 'public'}</span></p>
          {owner && <Button size="sm" variant="outline" disabled={busy} onClick={async () => { if (window.confirm('Unlink the landing zone repository? The landing zone stops working until a repository is linked again.') && await request(endpoint, 'DELETE')) await load() }}>Unlink</Button>}
        </div>
      ) : owner ? (
        <div className="mt-2">
          {!repositories && <Button size="sm" disabled={busy} onClick={chooseRepository}>Choose repository</Button>}
          {repositories && (repositories.length === 0 ? (
            <p className="text-sm text-slate-600 dark:text-slate-300">No repositories are available{status.installationFixed ? ' in this organization’s GitHub installation' : ''}. <a href={status.installUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-blue-700 underline dark:text-blue-400">Give the GitHub App access to the repository</a>, then try again.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="lz-repository" className="sr-only">Landing zone repository</label>
              <select id="lz-repository" value={choice} onChange={event => setChoice(event.target.value)} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-950">
                {repositories.map(repository => <option key={`${repository.installationId}:${repository.id}`} value={`${repository.installationId}:${repository.id}`}>{repository.fullName}</option>)}
              </select>
              <Button size="sm" disabled={busy || !choice} onClick={link}>Link repository</Button>
            </div>
          ))}
          <p className="mt-2 text-xs text-slate-500">The repository must be in the GitHub installation this organization uses{status.installationFixed ? '' : '; linking it fixes that installation for the organization’s projects too'}.</p>
        </div>
      ) : <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">No repository is linked yet. An organization owner links it.</p>}

      <h3 className="mt-5 text-sm font-semibold">Access</h3>
      {status.project ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">Organization owners and admins have admin access. Add other people from the landing zone’s People page.</p>
          <div className="flex gap-2">
            <Link href={`/landing-zones/${status.project.id}`} className="inline-flex h-9 items-center rounded-md bg-blue-600 px-3 text-sm font-medium text-white hover:bg-blue-700">Open landing zone</Link>
            {owner && <Button size="sm" variant="outline" disabled={busy} onClick={async () => { if (window.confirm('Remove the landing zone project and its list of people? The repository link and the repository itself are not touched.') && await request(`${endpoint}/project`, 'DELETE')) await load() }}>Remove</Button>}
          </div>
        </div>
      ) : owner ? (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={async event => { event.preventDefault(); if (await request(`${endpoint}/project`, 'POST', { name: name.trim() || undefined })) await load() }}>
          <div>
            <label htmlFor="lz-name" className="mb-1 block text-xs font-medium">Name</label>
            <Input id="lz-name" value={name} maxLength={100} onChange={event => setName(event.target.value)} />
          </div>
          <Button type="submit" size="sm" disabled={busy || !status.linked}>Create landing zone</Button>
          {!status.linked && <p className="w-full text-xs text-slate-500">Link the repository first.</p>}
        </form>
      ) : <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">The landing zone has not been created yet. An organization owner creates it.</p>}
    </section>
  )
}
