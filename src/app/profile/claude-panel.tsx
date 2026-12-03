'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { ClaudeModel } from '@/lib/ai/claude'

interface Status {
  configured: boolean
  connected: boolean
  defaultModel: string | null
}

export function ClaudePanel() {
  const [status, setStatus] = useState<Status | null>(null)
  const [models, setModels] = useState<ClaudeModel[]>([])
  const [key, setKey] = useState('')
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const response = await fetch('/api/ai/claude', { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to load Claude connection.')
      setStatus(result)
      setSelected(result.defaultModel || '')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to load Claude connection.')
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function send(method: 'POST' | 'PUT' | 'DELETE', body?: object) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch('/api/ai/claude', {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to update Claude connection.')
      if (method === 'POST') {
        setKey('')
        setStatus(previous => previous && { ...previous, connected: true, defaultModel: null })
        setModels(result.models)
        setMessage('Claude connected. Select a default model if you wish.')
      } else if (method === 'DELETE') {
        setStatus(previous => previous && { ...previous, connected: false, defaultModel: null })
        setModels([])
        setSelected('')
        setMessage('Claude disconnected. Revoke the API key with Anthropic if it is no longer needed.')
      } else {
        setModels(result.models)
        setSelected(result.defaultModel || '')
        setStatus(previous => previous && { ...previous, defaultModel: result.defaultModel })
        setMessage('model' in (body || {}) ? 'Default model saved.' : 'Claude model list refreshed. This does not guarantee every request will succeed.')
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to update Claude connection.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <h4 className="font-medium">Claude API</h4>
      {!status && !error && <p className="text-sm text-slate-500">Checking Claude connection...</p>}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {message && <p role="status" className="text-sm text-slate-600 dark:text-slate-300">{message}</p>}
      {!status && error && <Button variant="outline" type="button" onClick={load}>Try again</Button>}
      {status && !status.configured && (
        <p className="text-sm text-slate-600 dark:text-slate-300">An administrator must configure Azure Key Vault before Claude can be connected.</p>
      )}
      {status?.configured && !status.connected && (
        <form className="space-y-3" onSubmit={event => { event.preventDefault(); send('POST', { key }) }}>
          <p className="text-sm text-slate-600 dark:text-slate-300">Use a Claude API key, not a Claude subscription login. The key is stored in Azure Key Vault.</p>
          <label htmlFor="claude-api-key" className="block text-sm font-medium">Claude API key</label>
          <Input id="claude-api-key" type="password" autoComplete="off" maxLength={512} required value={key} onChange={event => setKey(event.target.value)} />
          <Button type="submit" disabled={busy || !key.trim()}>{busy ? 'Connecting...' : 'Connect Claude'}</Button>
        </form>
      )}
      {status?.configured && status.connected && (
        <div className="space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">Connected. {status.defaultModel ? `Default model: ${status.defaultModel}` : 'No default model selected.'}</p>
          <Button type="button" variant="outline" disabled={busy} onClick={() => send('PUT', { action: 'test' })}>Test connection and refresh models</Button>
          {models.length > 0 && (
            <form className="space-y-3" onSubmit={event => { event.preventDefault(); send('PUT', { action: 'select', model: selected }) }}>
              <label htmlFor="claude-model" className="block text-sm font-medium">Default Claude model</label>
              <select id="claude-model" value={selected} onChange={event => setSelected(event.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                <option value="">Select a model</option>
                {models.map(model => <option key={model.id} value={model.id}>{model.name} ({model.id})</option>)}
              </select>
              <Button type="submit" disabled={busy || !selected}>Save default model</Button>
            </form>
          )}
          <div><button type="button" disabled={busy} onClick={() => {
            if (window.confirm('Disconnect Claude and remove its key from this app? The vault may retain a recoverable copy.')) send('DELETE')
          }} className="text-sm text-slate-600 underline dark:text-slate-300">Disconnect Claude</button></div>
        </div>
      )}
    </div>
  )
}
