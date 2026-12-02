'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { GitHubRepository } from '@/lib/github/store'

interface Status {
  configured: boolean
  connected: boolean
  reason?: 'expired' | 'revoked' | null
  login?: string
  installUrl?: string
}

interface LinkedRepository extends GitHubRepository {
  accessible: boolean
}

export function githubAuthorizationMessage(result: string) {
  const messages: Record<string, string> = {
    connected: 'GitHub connected. You can choose a repository in a project.',
    cancelled: 'GitHub authorization was cancelled.',
    'invalid-state': 'GitHub authorization expired or could not be verified. Please try again.',
    failed: 'GitHub authorization failed. Check the GitHub App settings and try again.',
  }
  return messages[result] || 'GitHub authorization could not be completed.'
}

export function GitHubPanel({ projectId, onConnectionChange, canChangeRepository }: { projectId?: string, onConnectionChange?: () => void, canChangeRepository?: () => boolean }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [repositories, setRepositories] = useState<GitHubRepository[]>([])
  const [linked, setLinked] = useState<LinkedRepository | null>(null)
  const [selection, setSelection] = useState('')
  const [repositoryName, setRepositoryName] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/github/status', { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to load GitHub connection.')
      setStatus(result)
      setRepositories([])
      setLinked(null)
      if (result.connected && projectId) {
        const repoResponse = await fetch(`/api/github/repositories?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' })
        const repoResult = await repoResponse.json()
        if (!repoResponse.ok) throw new Error(repoResult.error || 'Unable to load repositories.')
        setRepositories(repoResult.repositories)
        setLinked(repoResult.linked)
      }
    } catch (error) {
      setStatus(null)
      setRepositories([])
      setLinked(null)
      setError(error instanceof Error ? error.message : 'Unable to load GitHub connection.')
    } finally {
      setLoading(false)
    }
  }, [projectId])

  useEffect(() => { load() }, [load])

  async function connect() {
    if (canChangeRepository && !canChangeRepository()) return
    setBusy(true)
    setError('')
    onConnectionChange?.()
    try {
      const response = await fetch(`/api/github/connect?returnTo=${projectId ? 'projects' : 'profile'}`, { method: 'POST' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to connect GitHub.')
      if (projectId) window.sessionStorage.setItem('github-selected-project', projectId)
      window.location.assign(result.url)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to connect GitHub.')
      setBusy(false)
    }
  }

  async function disconnect() {
    if (canChangeRepository && !canChangeRepository()) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/github/status', { method: 'DELETE' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to disconnect GitHub.')
      onConnectionChange?.()
      setMessage('GitHub disconnected from this app. Existing project links remain saved.')
      await load()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to disconnect GitHub.')
    } finally {
      setBusy(false)
    }
  }

  async function link(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (canChangeRepository && !canChangeRepository()) return
    const repository = repositories.find(item => `${item.installationId}:${item.id}` === selection)
    if (!repository) {
      setError('Select an available repository.')
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch('/api/github/repositories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, installationId: repository.installationId, repositoryId: repository.id }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to link repository.')
      setMessage('Repository linked to this project.')
      setSelection('')
      await load()
      onConnectionChange?.()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to link repository.')
    } finally {
      setBusy(false)
    }
  }

  async function createRepository(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!projectId || !window.confirm(`Create a private GitHub repository named ${status?.login}/${repositoryName.trim()}?`)) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      let response: Response
      let result: { error?: string, repository?: { fullName: string } }
      try {
        response = await fetch('/api/github/create-repository', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId, name: repositoryName }),
        })
        result = await response.json()
      } catch {
        throw new Error('Repository creation could not be confirmed. Check GitHub before retrying.')
      }
      if (!response.ok) throw new Error(result.error || 'Repository creation could not be confirmed. Check GitHub before retrying.')
      if (!result.repository?.fullName) throw new Error('Repository creation could not be confirmed. Check GitHub before retrying.')
      setMessage(`Created ${result.repository.fullName} on GitHub. It is not linked yet. Grant the GitHub App access if needed, refresh repositories, and link it below.`)
      setRepositoryName('')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Repository creation could not be confirmed. Check GitHub before retrying.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-6 border-t border-slate-200 pt-6 dark:border-slate-800">
      <h3 className="font-semibold">{projectId ? 'GitHub repository' : 'GitHub'}</h3>
      {loading && <p className="mt-3 text-sm text-slate-500">Checking GitHub connection...</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">{error}</p>}
      {!loading && error && !status && <Button type="button" variant="outline" className="mt-3" onClick={load}>Try again</Button>}
      {message && <p role="status" className="mt-3 text-sm text-slate-600 dark:text-slate-300">{message}</p>}
      {!loading && status && !status.configured && (
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">GitHub App setup is required before connecting repositories.</p>
      )}
      {!loading && status?.configured && !status.connected && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {status.reason ? 'Your GitHub authorization expired or was revoked. Reconnect to continue.' : projectId ? 'Connect GitHub to choose a repository for this project.' : 'Connect your GitHub account to use repositories in your projects.'}
          </p>
          <Button type="button" onClick={connect} disabled={busy}>{status.reason ? 'Reconnect GitHub' : 'Connect GitHub'}</Button>
        </div>
      )}
      {!loading && status?.connected && (
        <div className="mt-3 space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">Connected as {status.login}.</p>
          {projectId && <p className="text-sm text-slate-600 dark:text-slate-300">Link a repository to view and edit its IaC groups. Changes are saved to GitHub only when you choose to save them.</p>}
          {projectId && linked && (
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {linked.accessible ? (
                <>Linked: <a href={`https://github.com/${linked.fullName}`} target="_blank" rel="noopener noreferrer" className="font-medium text-blue-700 hover:underline dark:text-blue-400">{linked.fullName}</a></>
              ) : `Previously linked: ${linked.fullName}. Access is no longer available; check the installation or choose another repository.`}
            </p>
          )}
          {projectId && (
            <form onSubmit={createRepository} className="space-y-3">
              <label htmlFor="github-new-repository" className="block text-sm font-medium">Create a private repository in your GitHub account</label>
              <p className="text-sm text-slate-600 dark:text-slate-300">This creates an empty repository on GitHub. Linking it to this project is a separate step and may require granting the app access.</p>
              <Input id="github-new-repository" value={repositoryName} onChange={event => setRepositoryName(event.target.value)} required maxLength={100} pattern="[A-Za-z0-9_.-]+" placeholder="repository-name" />
              <Button type="submit" variant="outline" disabled={busy || !repositoryName.trim()}>{busy ? 'Please wait...' : 'Create private repository'}</Button>
            </form>
          )}
          {projectId && (repositories.length > 0 ? (
            <form onSubmit={link} className="space-y-3">
              <label htmlFor="github-repository" className="block text-sm font-medium">{linked ? 'Change repository' : 'Choose a repository'}</label>
              <select id="github-repository" value={selection} onChange={event => setSelection(event.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                <option value="">Select a repository</option>
                {repositories.map(repository => (
                  <option key={`${repository.installationId}:${repository.id}`} value={`${repository.installationId}:${repository.id}`}>
                    {repository.fullName} {repository.private ? '(private)' : '(public)'}
                  </option>
                ))}
              </select>
              <Button type="submit" disabled={busy || !selection}>Link repository</Button>
            </form>
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-300">No accessible repositories found. Install the app or grant it access to a repository, then refresh.</p>
          ))}
          <div className="flex flex-wrap items-center gap-4">
            {status.installUrl && <a href={status.installUrl} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-400">Install or manage GitHub App</a>}
            <button type="button" onClick={load} className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-400">{projectId ? 'Refresh repositories' : 'Refresh connection'}</button>
            <button type="button" onClick={disconnect} disabled={busy} className="text-sm text-slate-600 underline dark:text-slate-300">Disconnect</button>
          </div>
        </div>
      )}
    </div>
  )
}
