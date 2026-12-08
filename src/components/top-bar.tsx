'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { Bell, ChevronDown, LogOut, Sparkles } from 'lucide-react'

interface Item { id: string; kind: string; title: string; body: string; link: string; createdAt: string; readAt: string | null }

const pollMs = 60_000

function ago(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`
  return `${Math.floor(seconds / 86_400)} d ago`
}

// The bar across the top of every page: the notification bell and the profile button, at the right.
export function TopBar({ canLeave = () => true }: { canLeave?: () => boolean }) {
  const router = useRouter()
  const [items, setItems] = useState<Item[]>([])
  const [unread, setUnread] = useState(0)
  const [name, setName] = useState('')
  const [open, setOpen] = useState<'bell' | 'profile' | null>(null)
  const bar = useRef<HTMLDivElement | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/notifications', { cache: 'no-store' })
      if (!response.ok) return
      const data = await response.json()
      setItems(data.notifications)
      setUnread(data.unread)
    } catch {
      // The bell keeps what it had; the next poll tries again.
    }
  }, [])

  useEffect(() => {
    load()
    const timer = setInterval(load, pollMs)
    const refresh = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('focus', refresh) }
  }, [load])

  useEffect(() => {
    let active = true
    fetch('/api/profile', { cache: 'no-store' }).then(response => response.ok ? response.json() : null).then(data => { if (active && data?.profile?.displayName) setName(data.profile.displayName) }).catch(() => undefined)
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(null) }
    const outside = (event: MouseEvent) => { if (bar.current && !bar.current.contains(event.target as Node)) setOpen(null) }
    window.addEventListener('keydown', close)
    document.addEventListener('mousedown', outside)
    return () => { window.removeEventListener('keydown', close); document.removeEventListener('mousedown', outside) }
  }, [open])

  async function markRead(ids?: string[]) {
    try {
      const response = await fetch('/api/notifications/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ids ? { ids } : {}) })
      if (!response.ok) return
      const data = await response.json()
      setUnread(data.unread)
      setItems(current => current.map(item => !ids || ids.includes(item.id) ? { ...item, readAt: item.readAt ?? new Date().toISOString() } : item))
    } catch {
      // Left unread; it can be marked again.
    }
  }

  function openItem(item: Item) {
    if (!canLeave()) return
    setOpen(null)
    if (!item.readAt) markRead([item.id])
    router.push(item.link)
  }

  const initial = (name || '?').trim().charAt(0).toUpperCase()
  return (
    <div ref={bar} className="flex h-14 items-center justify-end gap-2 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900 lg:px-8">
      <div className="relative">
        <button type="button" aria-haspopup="dialog" aria-expanded={open === 'bell'} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} onClick={() => { setOpen(open === 'bell' ? null : 'bell'); if (open !== 'bell') load() }}
          className="relative rounded-full p-2 text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-slate-300 dark:hover:bg-slate-800">
          <Bell aria-hidden="true" className="h-5 w-5" />
          {unread > 0 && <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">{unread > 99 ? '99+' : unread}</span>}
        </button>
        {open === 'bell' && (
          <div role="dialog" aria-label="Notifications" className="absolute right-0 z-50 mt-2 w-96 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-700">
              <h2 className="text-sm font-semibold">Notifications</h2>
              <button type="button" disabled={unread === 0} onClick={() => markRead()} className="text-xs font-medium text-blue-700 hover:underline disabled:text-slate-400 disabled:no-underline dark:text-blue-400">Mark all read</button>
            </div>
            {items.length === 0 ? <p className="px-4 py-8 text-center text-sm text-slate-500">Nothing yet. Requests and pull request decisions show up here.</p> : (
              <ul className="max-h-96 overflow-y-auto">
                {items.map(item => (
                  <li key={item.id}>
                    <button type="button" onClick={() => openItem(item)} className={`flex w-full gap-3 border-b border-slate-100 px-4 py-3 text-left last:border-0 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800 ${item.readAt ? '' : 'bg-blue-50/60 dark:bg-blue-950/30'}`}>
                      <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.readAt ? 'bg-transparent' : 'bg-blue-600'}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{item.title}</span>
                        {item.body && <span className="mt-0.5 block truncate text-xs text-slate-600 dark:text-slate-400">{item.body}</span>}
                        <span className="mt-1 block text-[11px] text-slate-500">{ago(item.createdAt)}{item.readAt ? '' : ' · unread'}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="relative">
        <button type="button" aria-haspopup="menu" aria-expanded={open === 'profile'} onClick={() => setOpen(open === 'profile' ? null : 'profile')}
          className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-800">
          <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-600 text-sm font-semibold text-white">{initial}</span>
          <span className="hidden max-w-[10rem] truncate text-sm font-medium sm:block">{name || 'Profile'}</span>
          <ChevronDown aria-hidden="true" className="h-4 w-4 text-slate-500" />
        </button>
        {open === 'profile' && (
          <div role="menu" aria-label="Profile" className="absolute right-0 z-50 mt-2 w-56 rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <Link role="menuitem" href="/profile" onClick={event => { if (!canLeave()) event.preventDefault(); else setOpen(null) }} className="flex items-center gap-2 px-4 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800"><Sparkles aria-hidden="true" className="h-4 w-4" /> Profile and AI</Link>
            <button type="button" role="menuitem" onClick={() => { if (canLeave()) signOut({ callbackUrl: '/' }) }} className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800"><LogOut aria-hidden="true" className="h-4 w-4" /> Sign out</button>
          </div>
        )}
      </div>
    </div>
  )
}
