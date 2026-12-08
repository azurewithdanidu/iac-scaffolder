'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, ArrowLeft, Workflow } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { IdentityStep } from '../identity-step'
import { api, card, selectClass } from '../shared'

interface Template { id: string; title: string; description: string; roles: string[] }
interface Project { id: string; name: string; kind: string; organizationName: string }

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
const steps = ['Template', 'What to deploy', 'Azure identity']

// The gallery, what to deploy, and where the Azure identity comes from. The pipeline then continues on its own page.
export function PipelineWizard() {
  const router = useRouter()
  const [step, setStep] = useState(0)
  const [templates, setTemplates] = useState<Template[]>([])
  const [templateId, setTemplateId] = useState('')
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState('')
  const [groups, setGroups] = useState<string[]>([])
  const [branch, setBranch] = useState('main')
  const [groupsError, setGroupsError] = useState('')
  const [bicepPath, setBicepPath] = useState('')
  const [parameterFiles, setParameterFiles] = useState<string[]>([])
  const [parametersPath, setParametersPath] = useState('')
  const [name, setName] = useState('')
  const [scope, setScope] = useState<'resourceGroup' | 'subscription'>('resourceGroup')
  const [resourceGroup, setResourceGroup] = useState('')
  const [location, setLocation] = useState('')
  const [stackName, setStackName] = useState('')
  const [actionOnUnmanage, setActionOnUnmanage] = useState<'detach' | 'delete'>('detach')
  const [denySettingsMode, setDenySettingsMode] = useState<'none' | 'denyDelete' | 'denyWriteAndDelete'>('none')
  const [excluded, setExcluded] = useState('')
  const [pipelineId, setPipelineId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    Promise.all([api<{ templates: Template[] }>('/api/pipelines/templates'), api<{ projects: Project[] }>('/api/projects')]).then(([gallery, list]) => {
      if (gallery.ok) { setTemplates(gallery.data.templates); setTemplateId(gallery.data.templates[0]?.id ?? '') }
      if (list.ok) setProjects(list.data.projects)
    })
  }, [])

  const loadGroups = useCallback(async (id: string) => {
    setGroups([]); setBicepPath(''); setParameterFiles([]); setParametersPath(''); setGroupsError('')
    if (!id) return
    const result = await api<{ groups: Array<{ path: string }>; branch: string }>(`/api/github/iac?projectId=${encodeURIComponent(id)}`)
    if (!result.ok) { setGroupsError(result.error); return }
    setGroups(result.data.groups.map(group => group.path)); setBranch(result.data.branch)
  }, [])

  async function chooseGroup(path: string) {
    setBicepPath(path); setParameterFiles([]); setParametersPath('')
    if (!path) return
    const base = path.slice(path.lastIndexOf('/') + 1).replace(/\.bicep$/, '')
    setName(current => current || `Deploy ${base === 'main' ? path.split('/').slice(-2, -1)[0] ?? 'infrastructure' : base}`)
    const result = await api<{ parameterFiles: Array<{ path: string; managed?: boolean }> }>(`/api/github/iac?projectId=${encodeURIComponent(projectId)}&path=${encodeURIComponent(path)}`)
    if (result.ok) { const files = result.data.parameterFiles.filter(file => file.path.endsWith('.bicepparam')).map(file => file.path); setParameterFiles(files); setParametersPath(files[0] ?? '') }
  }

  const config = () => ({
    name: name.trim(), bicepPath, ...(parametersPath ? { parametersPath } : {}), scope, ...(scope === 'resourceGroup' ? { resourceGroup: resourceGroup.trim() } : { location: location.trim() }),
    stackName: stackName.trim() || slug(name), actionOnUnmanage, denySettingsMode, denyExcludedPrincipals: denySettingsMode === 'none' ? [] : excluded.split(/[\s,]+/).filter(Boolean), branch,
  })

  async function toIdentity() {
    setBusy(true); setError('')
    const result = pipelineId
      ? await api<{ pipeline: { id: string } }>(`/api/pipelines/${pipelineId}`, 'PATCH', { config: config() })
      : await api<{ pipeline: { id: string } }>('/api/pipelines', 'POST', { projectId, templateId, config: config() })
    setBusy(false)
    if (!result.ok) { setError(result.error); return }
    setPipelineId(result.data.pipeline.id); setStep(2)
  }

  const template = templates.find(item => item.id === templateId)
  const targetReady = !!projectId && !!bicepPath && name.trim().length > 0 && (scope === 'resourceGroup' ? resourceGroup.trim().length > 0 : location.trim().length > 0)
  return (
    <AppShell>
      <main className="max-w-4xl px-6 py-8 lg:px-8">
        <Link href="/pipelines" className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline dark:text-blue-400"><ArrowLeft aria-hidden="true" className="h-4 w-4" /> Pipelines</Link>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">New pipeline</h1>
        <ol className="mt-4 flex flex-wrap gap-2 text-sm" aria-label="Steps">
          {steps.map((title, index) => <li key={title} aria-current={step === index ? 'step' : undefined} className={`rounded-full px-3 py-1 ${step === index ? 'bg-blue-600 font-medium text-white' : index < step ? 'bg-blue-100 text-blue-900' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>{index + 1}. {title}</li>)}
        </ol>

        {step === 0 && (
          <section className="mt-6" aria-label="Gallery">
            <h2 className="text-lg font-semibold">Choose a template</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {templates.map(item => (
                <button key={item.id} type="button" aria-pressed={templateId === item.id} onClick={() => setTemplateId(item.id)} className={`${card} text-left ${templateId === item.id ? 'border-blue-600 ring-2 ring-blue-500/30' : 'hover:border-blue-400'}`}>
                  <Workflow aria-hidden="true" className="h-6 w-6 text-blue-600" /><span className="mt-3 block font-semibold">{item.title}</span><span className="mt-1 block text-sm text-slate-600 dark:text-slate-300">{item.description}</span>
                </button>
              ))}
            </div>
            <Button className="mt-5" disabled={!template} onClick={() => setStep(1)}>Continue</Button>
          </section>
        )}

        {step === 1 && (
          <section className={`${card} mt-6 space-y-4`} aria-label="What to deploy">
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label htmlFor="w-project" className="mb-1 block text-sm font-medium">Project</label>
                <select id="w-project" value={projectId} onChange={event => { setProjectId(event.target.value); loadGroups(event.target.value) }} className={selectClass}>
                  <option value="">Choose a project</option>{projects.map(project => <option key={project.id} value={project.id}>{project.name} ({project.organizationName})</option>)}
                </select></div>
              <div><label htmlFor="w-group" className="mb-1 block text-sm font-medium">Bicep file (IaC group)</label>
                <select id="w-group" value={bicepPath} onChange={event => chooseGroup(event.target.value)} disabled={!groups.length} className={selectClass}>
                  <option value="">{groups.length ? 'Choose a file' : 'Choose a project first'}</option>{groups.map(path => <option key={path} value={path}>{path}</option>)}
                </select></div>
            </div>
            {groupsError && <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">{groupsError}</p>}
            {bicepPath && <div><label htmlFor="w-params" className="mb-1 block text-sm font-medium">Parameter file</label>
              <select id="w-params" value={parametersPath} onChange={event => setParametersPath(event.target.value)} className={selectClass}>
                <option value="">None: the values are inside the template</option>{parameterFiles.map(path => <option key={path} value={path}>{path}</option>)}
              </select></div>}

            <div className="grid gap-4 sm:grid-cols-2">
              <div><label htmlFor="w-name" className="mb-1 block text-sm font-medium">Pipeline name</label><Input id="w-name" value={name} onChange={event => setName(event.target.value)} maxLength={60} /></div>
              <div><label htmlFor="w-stack" className="mb-1 block text-sm font-medium">Deployment stack name</label><Input id="w-stack" value={stackName} onChange={event => setStackName(event.target.value)} placeholder={slug(name) || 'name'} maxLength={90} /></div>
              <div><label htmlFor="w-scope" className="mb-1 block text-sm font-medium">Stack scope</label>
                <select id="w-scope" value={scope} onChange={event => setScope(event.target.value as 'resourceGroup' | 'subscription')} className={selectClass}><option value="resourceGroup">Resource group</option><option value="subscription">Subscription</option></select></div>
              {scope === 'resourceGroup'
                ? <div><label htmlFor="w-rg" className="mb-1 block text-sm font-medium">Resource group</label><Input id="w-rg" value={resourceGroup} onChange={event => setResourceGroup(event.target.value)} maxLength={90} /></div>
                : <div><label htmlFor="w-location" className="mb-1 block text-sm font-medium">Location</label><Input id="w-location" value={location} onChange={event => setLocation(event.target.value.toLowerCase())} placeholder="australiaeast" maxLength={40} /></div>}
              <div><label htmlFor="w-unmanage" className="mb-1 block text-sm font-medium">When a resource is removed from the Bicep</label>
                <select id="w-unmanage" value={actionOnUnmanage} onChange={event => setActionOnUnmanage(event.target.value as 'detach' | 'delete')} className={selectClass}><option value="detach">Leave it in Azure (detach)</option><option value="delete">Delete it from Azure</option></select></div>
              <div><label htmlFor="w-deny" className="mb-1 block text-sm font-medium">Protect managed resources</label>
                <select id="w-deny" value={denySettingsMode} onChange={event => setDenySettingsMode(event.target.value as typeof denySettingsMode)} className={selectClass}><option value="none">No protection</option><option value="denyDelete">Block deletes outside the stack</option><option value="denyWriteAndDelete">Block changes and deletes outside the stack</option></select></div>
            </div>
            {actionOnUnmanage === 'delete' && <p className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"><AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /> Removing a module from the Bicep will then delete the real resources it created, the next time a change is merged.</p>}
            {denySettingsMode !== 'none' && <div><label htmlFor="w-excluded" className="mb-1 block text-sm font-medium">Principals that may still change them (object IDs, up to five)</label><Input id="w-excluded" value={excluded} onChange={event => setExcluded(event.target.value)} placeholder="Separate with commas" spellCheck={false} /><p className="mt-1 text-xs text-slate-500">Deny settings also need the <span className="font-mono">manageDenySetting</span> permission, which the Owner role has and Contributor does not.</p></div>}
            {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
            <div className="flex gap-2"><Button variant="outline" onClick={() => setStep(0)}>Back</Button><Button disabled={!targetReady || busy} onClick={toIdentity}>{busy ? 'Saving...' : 'Continue'}</Button></div>
          </section>
        )}

        {step === 2 && pipelineId && (
          <section className={`${card} mt-6`} aria-label="Azure identity">
            <h2 className="text-lg font-semibold">Azure identity</h2>
            <p className="mb-4 mt-1 text-sm text-slate-600 dark:text-slate-300">The pipeline signs in to Azure as an app registration that trusts this repository. Provide its IDs, or ask an owner of the organization to create it.</p>
            <IdentityStep pipelineId={pipelineId} projectId={projectId} branch={branch} scopeKind={scope} resourceGroup={resourceGroup.trim()} onHave={() => router.push(`/pipelines/${pipelineId}`)} onRequested={() => router.push(`/pipelines/${pipelineId}`)} />
            <Button className="mt-4" variant="outline" onClick={() => setStep(1)}>Back</Button>
          </section>
        )}
      </main>
    </AppShell>
  )
}
