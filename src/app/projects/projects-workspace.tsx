'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { Boxes, Folder, Plus, ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ThemeToggle } from '@/components/theme-toggle'
import type { AccessibleProject as Project, OrganizationSummary } from '@/lib/project-store'

export function ProjectsWorkspace() {
  const router = useRouter()
  const [projects, setProjects] = useState<Project[]>([])
  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([])
  const [organizationId, setOrganizationId] = useState('')
  const [creatingOrganization, setCreatingOrganization] = useState(false)
  const [organizationName, setOrganizationName] = useState('')
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const [response, organizationResponse] = await Promise.all([fetch('/api/projects', { cache: 'no-store' }), fetch('/api/organizations', { cache: 'no-store' })])
        if (response.status === 401) {
          router.replace('/sign-in?expired=1')
          return
        }
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Unable to load your projects.')
        const organizationData = organizationResponse.ok ? await organizationResponse.json() : { organizations: [] }
        if (active) {
          setProjects(data.projects)
          setOrganizations(organizationData.organizations)
          const previous = window.sessionStorage.getItem('github-selected-project')
          window.sessionStorage.removeItem('github-selected-project')
          const result = new URLSearchParams(window.location.search).get('github')
          if (previous && result && data.projects.some((project: Project) => project.id === previous)) {
            router.replace(`/projects/${previous}/repository?github=${encodeURIComponent(result)}`)
          }
        }
      } catch (error) {
        if (active) {
          setError(error instanceof Error ? error.message : 'Unable to load your projects.')
        }
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [router])

  async function createProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, description, ...(organizationId ? { organizationId } : {}) }),
      })
      if (response.status === 401) {
        router.replace('/sign-in?expired=1')
        return
      }
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to create your project.')
      setProjects(previous => [data.project, ...previous])
      setName('')
      setDescription('')
      setCreating(false)
      router.push(`/projects/${data.project.id}`)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to create your project.')
    } finally {
      setSaving(false)
    }
  }

  async function createOrganization(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/organizations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: organizationName }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to create the organization.')
      router.push(`/organizations/${data.organization.id}`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to create the organization.')
      setSaving(false)
    }
  }

  const adminOrganizations = organizations
  const groups = organizations.map(organization => ({ organization, projects: projects.filter(project => project.organizationId === organization.id) }))

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-50">
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <Link href="/projects" className="flex items-center gap-2 font-semibold">
            <Boxes aria-hidden="true" className="h-6 w-6 text-blue-600 dark:text-blue-400" /> CloudBlueprint
          </Link>
          <div className="flex items-center gap-3">
            <Link href="/profile" className="text-sm font-medium text-slate-600 hover:text-blue-600 dark:text-slate-300">Profile</Link>
            <ThemeToggle />
            <Button variant="outline" size="sm" onClick={() => signOut({ callbackUrl: '/' })}>Sign out</Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-12">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div>
            <p className="text-sm font-medium text-blue-600 dark:text-blue-400">Your workspace</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight">Projects</h1>
            <p className="mt-3 max-w-2xl text-slate-600 dark:text-slate-300">
              Create a project or open one to manage its infrastructure.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setCreatingOrganization(true)} disabled={creatingOrganization || loading}>New organization</Button>
            <Button onClick={() => { setOrganizationId(adminOrganizations[0]?.id ?? ''); setCreating(true) }} disabled={creating || loading || adminOrganizations.length === 0}>
              <Plus aria-hidden="true" className="mr-2 h-4 w-4" /> New project
            </Button>
          </div>
        </div>

        <p className="mt-8 rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-200">
          Projects belong to an organization. Organization admins manage people and can open every project in it.
        </p>
        {error && <p role="alert" className="mt-5 text-sm text-red-700 dark:text-red-400">{error}</p>}

        {creatingOrganization && (
          <form onSubmit={createOrganization} className="mt-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-lg font-semibold">Create an organization</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">An organization groups projects and people. You become its owner and can invite other admins.</p>
            <div className="mt-4 max-w-md">
              <label htmlFor="organization-name" className="mb-1 block text-sm font-medium">Organization name</label>
              <Input id="organization-name" value={organizationName} onChange={event => setOrganizationName(event.target.value)} required maxLength={100} />
            </div>
            <div className="mt-5 flex gap-3">
              <Button type="submit" disabled={saving}>{saving ? 'Creating...' : 'Create organization'}</Button>
              <Button type="button" variant="outline" onClick={() => setCreatingOrganization(false)} disabled={saving}>Cancel</Button>
            </div>
          </form>
        )}

        {creating && (
          <form onSubmit={createProject} className="mt-6 rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-lg font-semibold">Create a project</h2>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="project-name" className="mb-1 block text-sm font-medium">Project name</label>
                <Input id="project-name" value={name} onChange={event => setName(event.target.value)} required maxLength={100} />
              </div>
              <div>
                <label htmlFor="project-description" className="mb-1 block text-sm font-medium">Description <span className="font-normal text-slate-500">(optional)</span></label>
                <Input id="project-description" value={description} onChange={event => setDescription(event.target.value)} maxLength={300} />
              </div>
            </div>
            {adminOrganizations.length > 1 && (
              <div className="mt-4 max-w-sm">
                <label htmlFor="project-organization" className="mb-1 block text-sm font-medium">Organization</label>
                <select id="project-organization" value={organizationId} onChange={event => setOrganizationId(event.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-950">
                  {adminOrganizations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </div>
            )}
            <div className="mt-5 flex gap-3">
              <Button type="submit" disabled={saving}>{saving ? 'Creating...' : 'Create project'}</Button>
              <Button type="button" variant="outline" onClick={() => setCreating(false)} disabled={saving}>Cancel</Button>
            </div>
          </form>
        )}

        <section className="mt-8" aria-labelledby="projects-heading">
          <h2 id="projects-heading" className="text-lg font-semibold">Your projects</h2>
          {loading && <p className="mt-4 text-sm text-slate-500">Loading projects...</p>}
          {!loading && projects.length === 0 && !error && (
            <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900">
              <Folder aria-hidden="true" className="mx-auto h-8 w-8 text-slate-400" />
              <h3 className="mt-4 font-semibold">No projects yet</h3>
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Create your first project to start organizing your infrastructure work.</p>
            </div>
          )}
          {!loading && groups.map(({ organization, projects: items }) => (
            <div key={organization.id} className="mt-8">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-base font-semibold">{organization.name} <span className="ml-1 text-xs font-medium text-slate-500 dark:text-slate-400">{organization.personal ? 'Personal' : organization.role === 'owner' ? 'Owner' : organization.role === 'admin' ? 'Admin' : 'Member'}</span></h3>
                <Link href={`/organizations/${organization.id}`} className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-400">{organization.role === 'member' ? 'View' : 'Manage'}</Link>
              </div>
              {items.length === 0 && <p className="mt-2 text-sm text-slate-500">No projects in this organization yet.</p>}
              <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {items.map(project => (
                  <Link key={project.id} href={`/projects/${project.id}`}
                    className="rounded-xl border border-slate-200 bg-white p-5 text-left transition hover:border-blue-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between">
                      <Folder aria-hidden="true" className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                      <ArrowRight aria-hidden="true" className="h-4 w-4 text-slate-400" />
                    </div>
                    <span className="mt-4 block font-semibold">{project.name}</span>
                    <span className="mt-1 block text-sm text-slate-500 dark:text-slate-400">{project.description || 'No description'}</span>
                    <span className="mt-4 block text-xs font-medium text-slate-500 dark:text-slate-400">{project.role === 'admin' ? 'Project admin' : 'Developer'}</span>
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </section>
      </main>
    </div>
  )
}
