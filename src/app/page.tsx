import Link from 'next/link'
import { ArrowRight, Boxes } from 'lucide-react'
import { ThemeToggle } from '@/components/theme-toggle'

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-50">
      <header className="border-b border-slate-200 dark:border-slate-800">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <Boxes aria-hidden="true" className="h-6 w-6 text-blue-600 dark:text-blue-400" />
            CloudBlueprint
          </Link>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <Link href="/sign-in" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
              Sign in
            </Link>
          </div>
        </div>
      </header>

      <main className="flex flex-1 items-center">
        <div className="mx-auto w-full max-w-6xl px-6 py-24 sm:py-32">
          <div className="max-w-3xl">
            <p className="mb-5 text-sm font-semibold uppercase tracking-widest text-blue-600 dark:text-blue-400">
              Infrastructure, thoughtfully planned
            </p>
            <h1 className="text-4xl font-semibold leading-tight tracking-tight sm:text-6xl">
              A clearer way to build your cloud infrastructure.
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-600 dark:text-slate-300">
              Bring your infrastructure work together in one place. Create a project and connect
              a GitHub repository to get started.
            </p>
            <Link href="/sign-in" className="mt-9 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-6 py-3 text-sm font-semibold text-white hover:bg-blue-700">
              Sign in to your workspace <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </main>
      <footer className="mx-auto w-full max-w-6xl px-6 py-6 text-sm text-slate-500 dark:text-slate-400">
        CloudBlueprint
      </footer>
    </div>
  )
}
