'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { ClaudeModel } from '@/lib/ai/claude'

interface Status {
  configured: boolean
  connected: boolean
  needsReconnect: boolean
  githubConnected: boolean
  defaultModel: string | null
}

export function CopilotPanel() {
  const [status, setStatus] = useState<Status | null>(null)
  const [models, setModels] = useState<ClaudeModel[]>([])
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const response = await fetch('/api/ai/copilot', { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to load Copilot connection.')
      setStatus(result)
      setSelected(result.defaultModel || '')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to load Copilot connection.')
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function send(action: 'connect' | 'test' | 'select' | 'disconnect') {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch('/api/ai/copilot', {
        method: action === 'disconnect' ? 'DELETE' : 'POST',
        headers: action === 'disconnect' ? undefined : { 'Content-Type': 'application/json' },
        body: action === 'disconnect' ? undefined : JSON.stringify(action === 'select' ? { action, model: selected } : { action }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to update Copilot connection.')
      if (action === 'disconnect') {
        setModels([])
        setSelected('')
        setMessage('Copilot disconnected. Your GitHub repository connection is unchanged.')
        await load()
      } else {
        setModels(result.models)
        setSelected(result.defaultModel || '')
        setStatus(previous => previous && { ...previous, connected: true, needsReconnect: false, defaultModel: result.defaultModel })
        setMessage(action === 'connect' ? 'Copilot connected.' : action === 'select' ? 'Default model saved.' : 'Copilot models refreshed. Availability can change.')
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to update Copilot connection.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
      <h4 className="font-medium">GitHub Copilot</h4>
      <p className="text-sm text-slate-600 dark:text-slate-300">Copilot uses your connected GitHub account and requires an eligible Copilot subscription. Connecting Copilot is separate from linking repositories.</p>
      {!status && !error && <p className="text-sm text-slate-500">Checking Copilot connection...</p>}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {message && <p role="status" className="text-sm text-slate-600 dark:text-slate-300">{message}</p>}
      {!status && error && <Button variant="outline" type="button" onClick={load}>Try again</Button>}
      {status && !status.configured && <p className="text-sm text-slate-600 dark:text-slate-300">Configure the GitHub App before connecting Copilot.</p>}
      {status?.configured && !status.githubConnected && <p className="text-sm text-slate-600 dark:text-slate-300">Connect or reconnect GitHub above, then refresh this section.</p>}
      {status?.configured && !status.connected && (
        <div className="flex flex-wrap gap-3">
          <Button type="button" disabled={busy || !status.githubConnected} onClick={() => send('connect')}>{busy ? 'Checking...' : 'Connect Copilot'}</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={load}>Refresh status</Button>
          {status.needsReconnect && <button type="button" disabled={busy} onClick={() => send('disconnect')} className="text-sm text-slate-600 underline dark:text-slate-300">Remove Copilot connection</button>}
        </div>
      )}
      {status?.connected && (
        <div className="space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">Connected. {status.defaultModel ? `Default model: ${status.defaultModel}` : 'No default model selected.'}</p>
          <Button type="button" variant="outline" disabled={busy} onClick={() => send('test')}>Test connection and refresh models</Button>
          {models.length > 0 && (
            <form className="space-y-3" onSubmit={event => { event.preventDefault(); send('select') }}>
              <label htmlFor="copilot-model" className="block text-sm font-medium">Default Copilot model</label>
              <select id="copilot-model" value={selected} onChange={event => setSelected(event.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950">
                <option value="">Select a model</option>
                {models.map(model => <option key={model.id} value={model.id}>{model.name} ({model.id})</option>)}
              </select>
              <Button type="submit" disabled={busy || !selected}>Save default model</Button>
            </form>
          )}
          <div><button type="button" disabled={busy} onClick={() => send('disconnect')} className="text-sm text-slate-600 underline dark:text-slate-300">Disconnect Copilot</button></div>
        </div>
      )}
    </div>
  )
}
