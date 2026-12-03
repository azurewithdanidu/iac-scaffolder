'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, Loader2, ShieldAlert, Sparkles, X, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { serializeCanvas, type CanvasModel } from '@/lib/canvas/model'

type Provider = 'claude' | 'copilot'
interface ProviderStatus { available: boolean; model: string | null; reason: string | null }
interface Consent { provider: Provider; includeCustomCode: boolean; grantedAt: string }
interface Answer {
  provider: Provider
  model: string
  summary: string
  results: Array<{ description: string; applied: boolean; reason?: string }>
  canvas: CanvasModel
  basedOn: string
}

const names: Record<Provider, string> = { claude: 'Claude', copilot: 'GitHub Copilot' }
const examples = [
  'Add a storage account and key vault with private endpoints in a new virtual network',
  'Add an App Service with its plan, integrated with the virtual network',
  'Give the app read access to the key vault secrets',
  'What required values are still missing?',
]

export function AssistantPanel({ projectId, model, onApply, onPreview, onClose }: {
  projectId: string
  model: CanvasModel
  onApply: (canvas: CanvasModel, summary: string) => void
  onPreview: (canvas: CanvasModel | null) => void
  onClose: () => void
}) {
  const [providers, setProviders] = useState<Record<Provider, ProviderStatus> | null>(null)
  const [consents, setConsents] = useState<Consent[]>([])
  const [provider, setProvider] = useState<Provider | null>(null)
  const [includeCustomCode, setIncludeCustomCode] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [working, setWorking] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [error, setError] = useState('')
  const abort = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    setError('')
    try {
      const response = await fetch(`/api/ai/assistant?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to load the assistant.')
      setProviders(data.providers)
      setConsents(data.consents)
      setProvider(current => current && data.providers[current]?.available ? current : (['copilot', 'claude'] as Provider[]).find(item => data.providers[item].available) ?? null)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to load the assistant.')
    }
  }, [projectId])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!working) return
    const started = Date.now()
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [working])
  useEffect(() => () => abort.current?.abort(), [])

  const consent = consents.find(item => item.provider === provider)

  async function post(body: object) {
    const response = await fetch('/api/ai/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId, ...body }), signal: abort.current?.signal })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || 'The assistant request failed.')
    return data
  }

  async function updateConsent(action: 'consent' | 'revoke') {
    if (!provider) return
    setError('')
    try {
      const data = await post(action === 'consent' ? { action, provider, includeCustomCode } : { action, provider })
      setConsents(data.consents)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update sharing.')
    }
  }

  async function ask(event?: React.FormEvent) {
    event?.preventDefault()
    if (!provider || !prompt.trim()) return
    setWorking(true)
    setElapsed(0)
    setError('')
    setAnswer(null)
    abort.current = new AbortController()
    const basedOn = serializeCanvas(model)
    try {
      const data = await post({ action: 'ask', provider, prompt: prompt.trim(), canvas: model })
      setAnswer({ ...data, basedOn })
    } catch (failure) {
      if (failure instanceof DOMException && failure.name === 'AbortError') setError('Request cancelled. Any work the provider already did may still count toward your usage.')
      else setError(failure instanceof Error ? failure.message : 'The assistant request failed.')
    } finally {
      setWorking(false)
      abort.current = null
    }
  }

  const applied = answer?.results.filter(result => result.applied) ?? []
  const skipped = answer?.results.filter(result => !result.applied) ?? []
  const stale = !!answer && answer.basedOn !== serializeCanvas(model)
  useEffect(() => {
    const hasChanges = !!answer && answer.results.some(result => result.applied)
    onPreview(answer && hasChanges && !stale ? answer.canvas : null)
  }, [answer, stale, onPreview])
  useEffect(() => () => onPreview(null), [onPreview])

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="flex items-center gap-2 font-semibold"><Sparkles className="h-4 w-4 text-violet-600" /> Design assistant</h4>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Describe what you need. The assistant looks up Azure Verified Modules and proposes canvas changes for you to review. It cannot save or deploy.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close assistant" className="rounded p-1 hover:bg-slate-200 dark:hover:bg-slate-800"><X className="h-4 w-4" /></button>
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
      {!providers && !error && <p role="status" className="text-sm text-slate-500">Checking your AI connections...</p>}

      {providers && (
        <div role="group" aria-label="AI provider" className="grid grid-cols-2 gap-2">
          {(['copilot', 'claude'] as Provider[]).map(item => (
            <button key={item} type="button" disabled={!providers[item].available || working} aria-pressed={provider === item} onClick={() => { setProvider(item); setAnswer(null) }}
              className={`rounded-lg border p-2 text-left text-xs ${provider === item ? 'border-violet-600 bg-violet-50 dark:bg-violet-950' : 'border-slate-300 dark:border-slate-600'} disabled:opacity-60`}>
              <span className="block font-semibold">{names[item]}</span>
              <span className="block truncate text-slate-500">{providers[item].available ? providers[item].model : providers[item].reason}</span>
            </button>
          ))}
        </div>
      )}
      {providers && !providers.claude.available && !providers.copilot.available && (
        <p className="text-sm text-slate-600 dark:text-slate-300">Connect Claude or GitHub Copilot and choose a default model in your <Link href="/profile" className="font-medium text-blue-700 underline dark:text-blue-400">profile</Link>.</p>
      )}

      {provider && !consent && (
        <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <p className="flex items-center gap-2 font-semibold"><ShieldAlert className="h-4 w-4" /> Allow sharing with {names[provider]}?</p>
          <p>For this project, each request sends your prompt and this group’s canvas design (resource names, modules, parameter values and links) to {names[provider]} using your connected account. Usage counts toward your {provider === 'claude' ? 'Anthropic API billing' : 'Copilot plan'}. Do not put secrets in prompts.</p>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 rounded" checked={includeCustomCode} onChange={event => setIncludeCustomCode(event.target.checked)} /> Also share custom Bicep from this group</label>
          <Button type="button" size="sm" onClick={() => updateConsent('consent')}>Allow for this project</Button>
        </div>
      )}

      {provider && consent && (
        <>
          <form onSubmit={ask} className="space-y-2">
            <label htmlFor="assistant-prompt" className="sr-only">Request</label>
            <textarea id="assistant-prompt" rows={4} maxLength={2000} value={prompt} disabled={working} onChange={event => setPrompt(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) ask() }}
              placeholder="e.g. Add a key vault with a private endpoint and let the app read its secrets"
              className="w-full rounded-md border border-slate-300 bg-white p-2 text-sm dark:border-slate-600 dark:bg-slate-900" />
            {!prompt && !answer && (
              <div className="flex flex-wrap gap-1">
                {examples.map(example => <button key={example} type="button" onClick={() => setPrompt(example)} className="rounded-full border border-slate-300 px-2 py-0.5 text-left text-[11px] hover:border-violet-500 dark:border-slate-600">{example}</button>)}
              </div>
            )}
            <div className="flex items-center gap-2">
              <Button type="submit" size="sm" disabled={working || !prompt.trim()}>{working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}{working ? `Working... ${elapsed}s` : `Ask ${names[provider]}`}</Button>
              {working && <Button type="button" size="sm" variant="outline" onClick={() => abort.current?.abort()}>Cancel</Button>}
            </div>
            <p className="text-[11px] text-slate-500">
              Sharing allowed {new Date(consent.grantedAt).toLocaleDateString()}{consent.includeCustomCode ? ', including custom Bicep' : ''}.{' '}
              <button type="button" className="underline" onClick={() => updateConsent('revoke')}>Stop sharing</button>
            </p>
          </form>

          {answer && (
            <section aria-label="Assistant proposal" className="space-y-3 rounded-lg border border-violet-200 bg-white p-3 dark:border-violet-900 dark:bg-slate-900">
              <p className="whitespace-pre-wrap text-sm">{answer.summary}</p>
              {answer.results.length > 0 && (
                <ul className="space-y-1 text-xs">
                  {applied.map((result, index) => <li key={`a${index}`} className="flex gap-1.5"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />{result.description}</li>)}
                  {skipped.map((result, index) => <li key={`s${index}`} className="flex gap-1.5 text-amber-800 dark:text-amber-300"><XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>{result.description}: skipped. {result.reason}</span></li>)}
                </ul>
              )}
              {applied.length > 0 && (
                <>
                  {stale && <p className="text-xs text-amber-700 dark:text-amber-400">The canvas changed after you asked. Ask again to include your latest edits.</p>}
                  <div className="flex gap-2">
                    <Button type="button" size="sm" disabled={stale} onClick={() => { onApply(answer.canvas, answer.summary); setAnswer(null); setPrompt('') }}>Apply {applied.length} change{applied.length === 1 ? '' : 's'}</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setAnswer(null)}>Discard</Button>
                  </div>
                  <p className="text-[11px] text-slate-500">Applying updates the canvas only. Review the values, then check and save as usual.</p>
                </>
              )}
              <p className="text-[11px] text-slate-500">{names[answer.provider]} · {answer.model}. AI can make mistakes; verify the design before saving.</p>
            </section>
          )}
        </>
      )}
    </div>
  )
}
