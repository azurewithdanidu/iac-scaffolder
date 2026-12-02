'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { signIn, signOut } from 'next-auth/react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { GitHubPanel, githubAuthorizationMessage } from '@/app/projects/github-panel'

interface Profile {
  displayName: string
  preferredRegion: string
}

export default function ProfilePage() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [status, setStatus] = useState<'loading' | 'signed-out' | 'ready' | 'unavailable'>('loading')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [githubMessage, setGithubMessage] = useState('')

  useEffect(() => {
    const url = new URL(window.location.href)
    const result = url.searchParams.get('github')
    if (result) {
      setGithubMessage(githubAuthorizationMessage(result))
      url.searchParams.delete('github')
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    }
    let active = true
    async function load() {
      try {
        const response = await fetch('/api/profile', { cache: 'no-store' })
        const data = await response.json()
        if (!active) return
        if (response.status === 401) {
          setStatus('signed-out')
          if (new URLSearchParams(window.location.search).has('error')) {
            setMessage('Sign-in could not be completed. Please try again or check your Entra configuration.')
          }
        } else if (response.ok) {
          setProfile(data.profile)
          setStatus('ready')
        } else {
          setMessage(data.error || 'Unable to load your profile.')
          setStatus('unavailable')
        }
      } catch {
        if (active) {
          setMessage('Unable to connect to the server. Please try again.')
          setStatus('unavailable')
        }
      }
    }
    load()
    return () => { active = false }
  }, [])

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setMessage('')
    try {
      const response = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
      })
      const data = await response.json()
      if (response.status === 401) {
        setProfile(null)
        setStatus('signed-out')
        setMessage('Your session has expired. Please sign in again.')
      } else if (!response.ok) {
        setMessage(data.error || 'Unable to save your profile.')
      } else {
        setProfile(data.profile)
        setMessage('Profile saved.')
      }
    } catch {
      setMessage('Unable to connect to the server. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 px-4 py-10 dark:from-gray-900 dark:to-gray-800">
      <div className="mx-auto max-w-xl">
        <Link href="/projects" className="text-sm text-blue-700 dark:text-blue-300">← Back to projects</Link>
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Your profile</CardTitle>
            <CardDescription>Sign in with Microsoft Entra External ID to manage your personal preferences.</CardDescription>
          </CardHeader>
          <CardContent>
            {status === 'loading' && <p>Loading your profile...</p>}
            {message && <p role="status" className="mb-4 text-sm text-gray-700 dark:text-gray-300">{message}</p>}
            {status === 'signed-out' && (
              <Button onClick={() => signIn('entra-external-id', { callbackUrl: '/projects' })}>
                Sign in or create an account
              </Button>
            )}
            {status === 'unavailable' && (
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Ask your administrator to configure sign-in, or see the setup guide in the repository.
              </p>
            )}
            {status === 'ready' && profile && (
              <form onSubmit={save} className="space-y-5">
                <div>
                  <label htmlFor="displayName" className="mb-1 block text-sm font-medium">Display name</label>
                  <Input id="displayName" required maxLength={100} value={profile.displayName}
                    onChange={event => setProfile({ ...profile, displayName: event.target.value })} />
                </div>
                <div>
                  <label htmlFor="preferredRegion" className="mb-1 block text-sm font-medium">Preferred Azure region</label>
                  <Input id="preferredRegion" maxLength={40} placeholder="e.g. eastus" value={profile.preferredRegion}
                    onChange={event => setProfile({ ...profile, preferredRegion: event.target.value })} />
                  <p className="mt-1 text-xs text-gray-500">Saved as a preference for future use.</p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save profile'}</Button>
                  <Button type="button" variant="outline" onClick={() => signOut({ callbackUrl: '/' })}>Sign out</Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
        {status === 'ready' && (
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Connections</CardTitle>
              <CardDescription>Manage the services you use with your projects.</CardDescription>
            </CardHeader>
            <CardContent>
              {githubMessage && <p role="status" className="text-sm text-gray-700 dark:text-gray-300">{githubMessage}</p>}
              <GitHubPanel onConnectionChange={() => setGithubMessage('')} />
              <div className="mt-6 space-y-4 border-t border-slate-200 pt-6 dark:border-slate-800">
                <h3 className="font-semibold">AI assistants</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">AI connections are planned for later. No credentials or project data are sent to AI providers.</p>
                <div className="flex items-center justify-between gap-4 text-sm"><span>Claude</span><span className="text-slate-500">Coming soon</span></div>
                <div className="flex items-center justify-between gap-4 text-sm"><span>GitHub Copilot</span><span className="text-slate-500">Coming soon</span></div>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  )
}
