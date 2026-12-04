'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { signIn } from 'next-auth/react'
import { Boxes } from 'lucide-react'
import { Button } from '@/components/ui/button'

// Only same-site paths are allowed, so the sign-in page cannot be used to redirect elsewhere.
function safeNext(): string {
  const next = new URLSearchParams(window.location.search).get('next') ?? ''
  return /^\/join\/[A-Za-z0-9_-]{20,80}$/.test(next) ? next : '/projects'
}

export default function SignInPage() {
  const router = useRouter()
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let active = true
    async function checkSession() {
      try {
        const response = await fetch('/api/profile', { cache: 'no-store' })
        if (!active) return
        if (response.ok) {
          router.replace(safeNext())
        } else if (response.status === 401) {
          setStatus('ready')
          if (new URLSearchParams(window.location.search).has('expired')) {
            setMessage('Your session has expired. Please sign in again.')
          } else if (new URLSearchParams(window.location.search).has('error')) {
            setMessage('Sign-in could not be completed. Please try again or check your Entra configuration.')
          }
        } else {
          setStatus('unavailable')
          setMessage(response.status === 503
            ? 'Sign-in is not available. Ask your administrator to configure Microsoft Entra External ID.'
            : 'Unable to check your session. Please try again.')
        }
      } catch {
        if (active) {
          setStatus('unavailable')
          setMessage('Unable to connect to the server. Please try again.')
        }
      }
    }
    checkSession()
    return () => { active = false }
  }, [router])

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-6 py-12 dark:bg-slate-950">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 inline-flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
          <Boxes aria-hidden="true" className="h-6 w-6 text-blue-600 dark:text-blue-400" />
          CloudBlueprint
        </Link>
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">Welcome to your workspace</h1>
          <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">
            Sign in or create an account to see and manage your projects.
          </p>
          {status === 'loading' && <p className="mt-6 text-sm text-slate-500">Checking sign-in...</p>}
          {message && <p role="status" className="mt-5 text-sm text-slate-600 dark:text-slate-300">{message}</p>}
          {status === 'ready' && (
            <Button className="mt-6 w-full" onClick={() => signIn('entra-external-id', { callbackUrl: safeNext() })}>
              Continue with Microsoft Entra
            </Button>
          )}
        </div>
      </div>
    </main>
  )
}
