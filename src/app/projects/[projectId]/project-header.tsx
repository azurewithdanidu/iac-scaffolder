'use client'

import Link from 'next/link'
import { signOut } from 'next-auth/react'
import { Boxes } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ThemeToggle } from '@/components/theme-toggle'

export function ProjectHeader({ canLeave = () => true }: { canLeave?: () => boolean }) {
  const guard = (event: React.MouseEvent) => { if (!canLeave()) event.preventDefault() }
  return (
    <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
        <Link href="/projects" onClick={guard} className="flex items-center gap-2 font-semibold">
          <Boxes aria-hidden="true" className="h-6 w-6 text-blue-600 dark:text-blue-400" /> CloudBlueprint
        </Link>
        <div className="flex items-center gap-3">
          <Link href="/profile" onClick={guard} className="text-sm font-medium text-slate-600 hover:text-blue-600 dark:text-slate-300">Profile</Link>
          <ThemeToggle />
          <Button variant="outline" size="sm" onClick={() => { if (canLeave()) signOut({ callbackUrl: '/' }) }}>Sign out</Button>
        </div>
      </div>
    </header>
  )
}
