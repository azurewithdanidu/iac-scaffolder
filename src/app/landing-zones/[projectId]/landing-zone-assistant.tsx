'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, Loader2, ShieldAlert, Sparkles, X, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { JsonValue } from '@/lib/canvas/model'

type Provider = 'claude' | 'copilot'
interface ProviderStatus { available: boolean; model: string | null; reason: string | null }
interface Consent { provider: Provider; includeCustomCode: boolean; grantedAt: string }
interface Result { path: string; name: string; applied: boolean; before: JsonValue | null; after: JsonValue | null; reason?: string }
interface Message { role: 'user' | 'assistant'; text: string; results?: Result[]; used?: boolean; provider?: Provider; model?: string }
export interface ProposedChange { path: string; name: string; value: JsonValue }

const names: Record<Provider, string> = { claude: 'Claude', copilot: 'GitHub Copilot' }
const examples = [
  'What does each value in the selected file control?',
  'Set deployBastion to false in the test files',
  'Which values differ between the prod and test files?',
]
const show = (value: JsonValue | null) => { const text = JSON.stringify(value); return text && text.length > 70 ? `${text.slice(0, 67)}...` : text }

// A chat that proposes new values for the parameter files. It only reads files and returns values: the person adds them to their own
// unsaved changes, reviews or edits them like any other change, and opens the pull request as usual.
export function LandingZoneAssistant({ projectId, selectedPath, staged, onApply, onClose }: {
  projectId: string
  selectedPath: string | null
  staged: Record<string, Record<string, JsonValue>>
  onApply: (changes: ProposedChange[]) => void
  onClose: () => void
}) {
  const [providers, setProviders] = useState<Record<Provider, ProviderStatus> | null>(null)
  const [consents, setConsents] = useState<Consent[]>([])
  const [provider, setProvider] = useState<Provider | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [prompt, setPrompt] = useState('')
  const [working, setWorking] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  const abort = useRef<AbortController | null>(null)
  const end = useRef<HTMLDivElement | null>(null)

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
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }) }, [messages, working])

  const consent = consents.find(item => item.provider === provider)

  async function updateConsent(action: 'consent' | 'revoke') {
    if (!provider) return
    setError('')
    try {
      const response = await fetch('/api/ai/assistant', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'consent' ? { action, projectId, provider, includeCustomCode: false } : { action, projectId, provider }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Unable to update sharing.')
      setConsents(data.consents)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update sharing.')
    }
  }

  async function ask(event?: React.FormEvent) {
    event?.preventDefault()
    const text = prompt.trim()
    if (!provider || !text || working) return
    const history = messages.slice(-6).map(message => ({ role: message.role, text: message.text.slice(0, 1500) }))
    setMessages(current => [...current, { role: 'user', text }])
    setPrompt('')
    setWorking(true)
    setElapsed(0)
    setError('')
    abort.current = new AbortController()
    try {
      const response = await fetch(`/api/landing-zones/${projectId}/assistant`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.current.signal,
        body: JSON.stringify({ provider, prompt: text, ...(selectedPath ? { selectedPath } : {}), staged, history }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'The assistant request failed.')
      setMessages(current => [...current, { role: 'assistant', text: data.summary, results: data.results, provider: data.provider, model: data.model }])
    } catch (failure) {
      if (failure instanceof DOMException && failure.name === 'AbortError') setError('Request cancelled. Any work the provider already did may still count toward your usage.')
      else setError(failure instanceof Error ? failure.message : 'The assistant request failed.')
    } finally {
      setWorking(false)
      abort.current = null
    }
  }

  function use(index: number) {
    const message = messages[index]
    const accepted = (message.results ?? []).filter(result => result.applied)
    onApply(accepted.map(result => ({ path: result.path, name: result.name, value: result.after as JsonValue })))
    setMessages(current => current.map((item, position) => position === index ? { ...item, used: true } : item))
  }

  return (
    <section aria-labelledby="lz-ai" className="mt-3 rounded-xl border border-violet-200 bg-white p-4 dark:border-violet-900 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 id="lz-ai" className="flex items-center gap-2 font-semibold"><Sparkles aria-hidden="true" className="h-4 w-4 text-violet-600" /> Ask AI</h3>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Describe the change you want. The assistant reads the parameter files and proposes new values, which you add to your changes, review and send as a pull request. It cannot save, change templates or deploy.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close assistant" className="rounded p-1 hover:bg-slate-200 dark:hover:bg-slate-800"><X className="h-4 w-4" /></button>
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">{error}</p>}
      {!providers && !error && <p role="status" className="mt-3 text-sm text-slate-500">Checking your AI connections...</p>}

      {providers && (
        <div role="group" aria-label="AI provider" className="mt-3 grid max-w-md grid-cols-2 gap-2">
          {(['copilot', 'claude'] as Provider[]).map(item => (
            <button key={item} type="button" disabled={!providers[item].available || working} aria-pressed={provider === item} onClick={() => setProvider(item)}
              className={`rounded-lg border p-2 text-left text-xs ${provider === item ? 'border-violet-600 bg-violet-50 dark:bg-violet-950' : 'border-slate-300 dark:border-slate-600'} disabled:opacity-60`}>
              <span className="block font-semibold">{names[item]}</span>
              <span className="block truncate text-slate-500">{providers[item].available ? providers[item].model : providers[item].reason}</span>
            </button>
          ))}
        </div>
      )}
      {providers && !providers.claude.available && !providers.copilot.available && (
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">Connect Claude or GitHub Copilot and choose a default model in your <Link href="/profile" className="font-medium text-blue-700 underline dark:text-blue-400">profile</Link>.</p>
      )}

      {provider && !consent && (
        <div className="mt-3 max-w-2xl space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <p className="flex items-center gap-2 font-semibold"><ShieldAlert aria-hidden="true" className="h-4 w-4" /> Allow sharing with {names[provider]}?</p>
          <p>For this landing zone, each request sends your prompt and the parameter files the assistant reads (file names, parameter names, descriptions and plain values) to {names[provider]} using your connected account. Expressions, environment variables and secure values are never sent. Usage counts toward your {provider === 'claude' ? 'Anthropic API' : 'Copilot'} plan. You can stop sharing at any time.</p>
          <Button type="button" size="sm" onClick={() => updateConsent('consent')}>Allow for this landing zone</Button>
        </div>
      )}

      {provider && consent && (
        <>
          {messages.length > 0 && (
            <ul aria-label="Conversation" className="mt-3 max-h-96 space-y-3 overflow-y-auto pr-1">
              {messages.map((message, index) => {
                const applied = (message.results ?? []).filter(result => result.applied)
                const skipped = (message.results ?? []).filter(result => !result.applied)
                return (
                  <li key={index} className={message.role === 'user' ? 'ml-8 rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800' : 'mr-8 space-y-2 rounded-lg border border-violet-200 p-3 dark:border-violet-900'}>
                    <p className="whitespace-pre-wrap text-sm">{message.text}</p>
                    {message.role === 'assistant' && (message.results?.length ?? 0) > 0 && (
                      <ul className="space-y-1 text-xs">
                        {applied.map((result, position) => <li key={`a${position}`} className="flex gap-1.5"><CheckCircle2 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /><span className="break-all"><span className="font-mono">{result.path}</span> · <span className="font-mono">{result.name}</span>: <span className="text-red-700 line-through dark:text-red-400">{show(result.before)}</span> → <span className="text-emerald-700 dark:text-emerald-400">{show(result.after)}</span></span></li>)}
                        {skipped.map((result, position) => <li key={`s${position}`} className="flex gap-1.5 text-amber-800 dark:text-amber-300"><XCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span className="break-all">{result.name ? <><span className="font-mono">{result.name}</span>: skipped. </> : 'Skipped. '}{result.reason}</span></li>)}
                      </ul>
                    )}
                    {message.role === 'assistant' && applied.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button type="button" size="sm" disabled={message.used} onClick={() => use(index)}>{message.used ? 'Added to your changes' : `Add ${applied.length} change${applied.length === 1 ? '' : 's'} to my changes`}</Button>
                        {!message.used && <span className="text-[11px] text-slate-500">You can review, edit or revert them before opening a pull request.</span>}
                      </div>
                    )}
                    {message.role === 'assistant' && message.provider && <p className="text-[11px] text-slate-500">{names[message.provider]} · {message.model}. AI can make mistakes; check the values before opening a pull request.</p>}
                  </li>
                )
              })}
            </ul>
          )}
          <div ref={end} />

          <form onSubmit={ask} className="mt-3 space-y-2">
            <label htmlFor="lz-ai-prompt" className="sr-only">Request</label>
            <textarea id="lz-ai-prompt" rows={3} maxLength={2000} value={prompt} disabled={working} onChange={event => setPrompt(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) ask() }}
              placeholder={selectedPath ? `e.g. Change the address space in ${selectedPath.split('/').pop()}` : 'e.g. Set the SKU to Standard in the test files'}
              className="w-full rounded-md border border-slate-300 bg-white p-2 text-sm dark:border-slate-600 dark:bg-slate-900" />
            {messages.length === 0 && !prompt && (
              <div className="flex flex-wrap gap-1">
                {examples.map(example => <button key={example} type="button" onClick={() => setPrompt(example)} className="rounded-full border border-slate-300 px-2 py-0.5 text-left text-[11px] hover:border-violet-500 dark:border-slate-600">{example}</button>)}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={working || !prompt.trim()}>{working ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}{working ? `Working... ${elapsed}s` : `Ask ${names[provider]}`}</Button>
              {working && <Button type="button" size="sm" variant="outline" onClick={() => abort.current?.abort()}>Cancel</Button>}
              {messages.length > 0 && !working && <Button type="button" size="sm" variant="ghost" onClick={() => setMessages([])}>Clear conversation</Button>}
            </div>
            <p className="text-[11px] text-slate-500">
              Sharing allowed {new Date(consent.grantedAt).toLocaleDateString()}.{' '}
              <button type="button" className="underline" onClick={() => updateConsent('revoke')}>Stop sharing</button>
            </p>
          </form>
        </>
      )}
    </section>
  )
}
