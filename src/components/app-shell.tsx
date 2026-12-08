'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { Boxes, Building2, ChevronRight, GitPullRequest, Folder, GitBranch, LayoutDashboard, Layers, Menu, Settings, Sparkles, Users, Workflow, X, LogOut } from 'lucide-react'
import { ThemeToggle } from '@/components/theme-toggle'
import { TopBar } from '@/components/top-bar'
import type { OrganizationRole, OrganizationSummary, ProjectRole } from '@/lib/project-store'

export interface ShellProject { id: string; name: string; role: ProjectRole; organizationName?: string }
// The landing zone the page belongs to, which adds its own section to the menu.
export interface ShellLandingZone { id: string; name: string; role: ProjectRole; organizationName: string }

interface AppShellProps {
  children: React.ReactNode
  project?: ShellProject
  landingZone?: ShellLandingZone
  // Blocks navigation when the page has unsaved work.
  canLeave?: () => boolean
}

// A project the person can open, as listed under its organization.
interface NavProject { id: string; name: string; kind: 'standard' | 'landing-zone'; organizationId: string }
const collapsedKey = 'cloudblueprint-collapsed-organizations'
const roleLabels: Record<OrganizationRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' }

function NavLink({ href, icon: Icon, children, pathname, onNavigate, exact = true }: {
  href: string; icon: typeof Folder; children: React.ReactNode; pathname: string; onNavigate: (event: React.MouseEvent) => void; exact?: boolean
}) {
  const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`)
  return (
    <Link href={href} onClick={onNavigate} aria-current={active ? 'page' : undefined}
      className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 ${active
        ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>
      <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
    </Link>
  )
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="mb-1 mt-6 px-3 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{children}</p>
}

export function AppShell({ children, project, landingZone, canLeave = () => true }: AppShellProps) {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([])
  const [landingZones, setLandingZones] = useState<Array<{ id: string }>>([])
  const [projects, setProjects] = useState<NavProject[]>([])
  // Requests waiting for this person to decide, shown on the Pipelines item.
  const [pendingRequests, setPendingRequests] = useState(0)
  // Organizations the person folded away in the menu; remembered between visits.
  const [collapsed, setCollapsed] = useState<string[]>([])
  const guard = (event: React.MouseEvent) => {
    if (!canLeave()) { event.preventDefault(); return }
    setOpen(false)
  }

  useEffect(() => {
    let active = true
    fetch('/api/organizations', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : { organizations: [] })
      .then(data => { if (active) setOrganizations(data.organizations) })
      .catch(() => undefined)
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    fetch('/api/projects', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : { projects: [] })
      .then(data => { if (active) setProjects(data.projects) })
      .catch(() => undefined)
    try { const saved = JSON.parse(window.localStorage.getItem(collapsedKey) ?? '[]'); if (Array.isArray(saved)) setCollapsed(saved.filter(item => typeof item === 'string')) } catch { /* nothing remembered */ }
    return () => { active = false }
  }, [])

  const fold = (organizationId: string) => setCollapsed(current => {
    const next = current.includes(organizationId) ? current.filter(item => item !== organizationId) : [...current, organizationId]
    try { window.localStorage.setItem(collapsedKey, JSON.stringify(next)) } catch { /* the choice is only not remembered */ }
    return next
  })

  useEffect(() => {
    let active = true
    fetch('/api/oidc-requests', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : { pending: 0 })
      .then(data => { if (active) setPendingRequests(typeof data.pending === 'number' ? data.pending : 0) })
      .catch(() => undefined)
    return () => { active = false }
  }, [])

  // The menu item shows only for people who can open a landing zone.
  useEffect(() => {
    let active = true
    fetch('/api/landing-zones', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : { landingZones: [] })
      .then(data => { if (active) setLandingZones(data.landingZones) })
      .catch(() => undefined)
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])

  const isProjectAdmin = project?.role === 'admin'
  const isLandingZoneAdmin = landingZone?.role === 'admin'
  // The open project's own pages are listed under it in its organization; until the list has loaded they have a section of their own.
  const projectListed = !!project && projects.some(item => item.id === project.id)
  const nav = (
    <nav aria-label="Main" className="flex h-full flex-col">
      <Link href="/projects" onClick={guard} className="flex items-center gap-2 px-3 py-1 font-semibold">
        <Boxes aria-hidden="true" className="h-6 w-6 text-blue-600 dark:text-blue-400" /> CloudBlueprint
      </Link>

      <div className="mt-4 flex-1 overflow-y-auto">
        <NavLink href="/projects" icon={Folder} pathname={pathname} onNavigate={guard}><span className="truncate">Projects</span></NavLink>
        <NavLink href="/profile" icon={Sparkles} pathname={pathname} onNavigate={guard}><span className="truncate">Profile and AI</span></NavLink>

        <NavLink href="/pipelines" icon={Workflow} pathname={pathname} onNavigate={guard} exact={false}>
          <span className="truncate">Pipelines</span>
          {pendingRequests > 0 && <span aria-label={`${pendingRequests} requests waiting`} className="ml-auto shrink-0 rounded-full bg-red-600 px-1.5 text-[11px] font-semibold text-white">{pendingRequests}</span>}
        </NavLink>

        {landingZones.length > 0 && (
          <NavLink href={landingZones.length === 1 ? `/landing-zones/${landingZones[0].id}` : '/landing-zones'} icon={Layers} pathname={pathname} onNavigate={guard} exact={false}>
            <span className="truncate">Landing zone</span>
          </NavLink>
        )}

        {project && !projectListed && (
          <>
            <SectionLabel>{project.name}</SectionLabel>
            {project.organizationName && <p className="px-3 pb-1 text-xs text-slate-500 dark:text-slate-400">{project.organizationName}</p>}
            <NavLink href={`/projects/${project.id}`} icon={LayoutDashboard} pathname={pathname} onNavigate={guard}><span className="truncate">Overview</span></NavLink>
            {isProjectAdmin && <NavLink href={`/projects/${project.id}/approvals`} icon={GitPullRequest} pathname={pathname} onNavigate={guard}><span className="truncate">Approvals</span></NavLink>}
            {isProjectAdmin && <NavLink href={`/projects/${project.id}/repository`} icon={GitBranch} pathname={pathname} onNavigate={guard}><span className="truncate">Repository</span></NavLink>}
            <NavLink href={`/projects/${project.id}/settings`} icon={Settings} pathname={pathname} onNavigate={guard}><span className="truncate">{isProjectAdmin ? 'Settings and people' : 'Settings'}</span></NavLink>
          </>
        )}

        {landingZone && (
          <>
            <SectionLabel>{landingZone.name}</SectionLabel>
            <p className="px-3 pb-1 text-xs text-slate-500 dark:text-slate-400">{landingZone.organizationName}</p>
            <NavLink href={`/landing-zones/${landingZone.id}`} icon={LayoutDashboard} pathname={pathname} onNavigate={guard}><span className="truncate">Overview</span></NavLink>
            {isLandingZoneAdmin && <NavLink href={`/landing-zones/${landingZone.id}/approvals`} icon={GitPullRequest} pathname={pathname} onNavigate={guard}><span className="truncate">Approvals</span></NavLink>}
            {isLandingZoneAdmin && <NavLink href={`/landing-zones/${landingZone.id}/people`} icon={Users} pathname={pathname} onNavigate={guard}><span className="truncate">People</span></NavLink>}
          </>
        )}

        {organizations.length > 0 && (
          <>
            <SectionLabel>Organizations</SectionLabel>
            {organizations.map(organization => {
              const items = projects.filter(item => item.organizationId === organization.id)
              const holdsOpenProject = !!project && items.some(item => item.id === project.id)
              const folded = collapsed.includes(organization.id) && !holdsOpenProject
              return (
                <div key={organization.id}>
                  <div className="flex items-center">
                    <button type="button" aria-expanded={!folded} aria-label={`${folded ? 'Show' : 'Hide'} the projects of ${organization.name}`} onClick={() => fold(organization.id)}
                      className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"><ChevronRight aria-hidden="true" className={`h-4 w-4 transition-transform ${folded ? '' : 'rotate-90'}`} /></button>
                    <div className="min-w-0 flex-1">
                      <NavLink href={`/organizations/${organization.id}`} icon={Building2} pathname={pathname} onNavigate={guard}>
                        <span className="truncate">{organization.name}</span>
                        <span className="shrink-0 text-xs font-normal text-slate-500 dark:text-slate-400">{organization.personal ? 'Personal' : roleLabels[organization.role]}</span>
                      </NavLink>
                    </div>
                  </div>
                  {!folded && (items.length === 0
                    ? <p className="ml-9 px-3 py-1 text-xs text-slate-500 dark:text-slate-400">No projects</p>
                    : (
                      <ul className="ml-4 border-l border-slate-200 pl-2 dark:border-slate-800">
                        {items.map(item => (
                          <li key={item.id}>
                            {project?.id === item.id ? (
                              <>
                                <Link href={`/projects/${item.id}`} onClick={guard} className="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-semibold text-slate-900 dark:text-slate-50">
                                  {item.kind === 'landing-zone' ? <Layers aria-hidden="true" className="h-4 w-4 shrink-0" /> : <Folder aria-hidden="true" className="h-4 w-4 shrink-0" />}<span className="truncate">{item.name}</span>
                                </Link>
                                <ul className="ml-4 border-l border-slate-200 pl-2 dark:border-slate-800">
                                  <li><NavLink href={`/projects/${item.id}`} icon={LayoutDashboard} pathname={pathname} onNavigate={guard}><span className="truncate">Overview</span></NavLink></li>
                                  {isProjectAdmin && <li><NavLink href={`/projects/${item.id}/approvals`} icon={GitPullRequest} pathname={pathname} onNavigate={guard}><span className="truncate">Approvals</span></NavLink></li>}
                                  {isProjectAdmin && <li><NavLink href={`/projects/${item.id}/repository`} icon={GitBranch} pathname={pathname} onNavigate={guard}><span className="truncate">Repository</span></NavLink></li>}
                                  <li><NavLink href={`/projects/${item.id}/settings`} icon={Settings} pathname={pathname} onNavigate={guard}><span className="truncate">{isProjectAdmin ? 'Settings and people' : 'Settings'}</span></NavLink></li>
                                </ul>
                              </>
                            ) : (
                              <NavLink href={`/projects/${item.id}`} icon={item.kind === 'landing-zone' ? Layers : Folder} pathname={pathname} onNavigate={guard} exact={false}>
                                <span className="truncate" title={item.kind === 'landing-zone' ? `${item.name} (landing zone)` : item.name}>{item.name}</span>
                              </NavLink>
                            )}
                          </li>
                        ))}
                      </ul>
                    ))}
                </div>
              )
            })}
          </>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
        <ThemeToggle />
        <button type="button" onClick={() => { if (canLeave()) signOut({ callbackUrl: '/' }) }}
          className="inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
          <LogOut aria-hidden="true" className="h-4 w-4" /> Sign out
        </button>
      </div>
    </nav>
  )

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-50 lg:flex">
      <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:sticky lg:top-0 lg:block lg:h-screen">
        {nav}
      </aside>

      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900 lg:hidden">
        <Link href="/projects" onClick={guard} className="flex items-center gap-2 font-semibold">
          <Boxes aria-hidden="true" className="h-6 w-6 text-blue-600 dark:text-blue-400" /> CloudBlueprint
        </Link>
        <button type="button" onClick={() => setOpen(true)} aria-label="Open navigation" aria-expanded={open}
          className="rounded-md p-2 hover:bg-slate-100 dark:hover:bg-slate-800"><Menu className="h-5 w-5" /></button>
      </header>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button type="button" aria-label="Close navigation" className="absolute inset-0 bg-slate-900/50" onClick={() => setOpen(false)} />
          <div className="relative h-full w-72 max-w-[85%] bg-white p-4 shadow-xl dark:bg-slate-900">
            <button type="button" onClick={() => setOpen(false)} aria-label="Close navigation" className="absolute right-3 top-3 rounded-md p-2 hover:bg-slate-100 dark:hover:bg-slate-800"><X className="h-5 w-5" /></button>
            {nav}
          </div>
        </div>
      )}

      <div className="min-w-0 flex-1">
        <TopBar canLeave={canLeave} />
        {children}
      </div>
    </div>
  )
}
