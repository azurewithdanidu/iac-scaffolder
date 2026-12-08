import Link from 'next/link'
import { ArrowDown, ArrowRight, Boxes, GitPullRequest, Layers3, Workflow } from 'lucide-react'
import { ThemeToggle } from '@/components/theme-toggle'
import { ProjectWalkthrough } from './project-walkthrough'

const features = [
  { icon: Layers3, title: 'Design together', description: 'Organize projects and shape your Azure infrastructure on a visual canvas.' },
  { icon: GitPullRequest, title: 'Review every change', description: 'Propose infrastructure changes through GitHub pull requests before they reach your repository.' },
  { icon: Workflow, title: 'Prepare deployments', description: 'Build deployment workflows and coordinate Azure access with your organization.' },
]

export default function HomePage() {
  return (
    <div className="min-h-screen bg-[#f7f9fc] text-slate-950 dark:bg-[#080f1c] dark:text-slate-50">
      <header className="border-b border-slate-200/80 dark:border-white/10">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-5 lg:px-10">
          <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <Boxes aria-hidden="true" className="h-6 w-6 text-blue-600 dark:text-blue-400" />
            CloudBlueprint
          </Link>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <Link href="/sign-in" className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700">
              Sign in
            </Link>
          </div>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-7xl items-center gap-12 px-6 pb-20 pt-16 sm:pt-24 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16 lg:px-10 lg:pb-28 lg:pt-28">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold tracking-wide text-blue-800 dark:border-blue-400/20 dark:bg-blue-400/10 dark:text-blue-300">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-blue-500" />
              A shared workspace for Azure infrastructure
            </p>
            <h1 className="mt-7 max-w-2xl text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl xl:text-6xl">
              From cloud ideas to infrastructure, together.
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-slate-600 dark:text-slate-300">
              Design, review and prepare your infrastructure for deployment in one place. Keep your team in the conversation and your changes in GitHub.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-4">
              <Link href="/sign-in" className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700">
                Open your workspace <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
              <a href="#walkthrough" className="inline-flex items-center gap-2 rounded-lg px-2 py-3 text-sm font-semibold text-slate-700 hover:text-blue-700 dark:text-slate-200 dark:hover:text-blue-300">
                See how it works <ArrowDown aria-hidden="true" className="h-4 w-4" />
              </a>
            </div>
          </div>
          <ProjectWalkthrough />
        </section>

        <section aria-labelledby="features-heading" className="border-y border-slate-200 bg-white dark:border-white/10 dark:bg-slate-900/50">
          <div className="mx-auto max-w-7xl px-6 py-16 lg:px-10 lg:py-20">
            <p className="text-sm font-semibold text-blue-700 dark:text-blue-400">Built for infrastructure teams</p>
            <h2 id="features-heading" className="mt-3 max-w-2xl text-3xl font-semibold tracking-tight sm:text-4xl">A clearer path from design to delivery.</h2>
            <div className="mt-10 grid gap-8 md:grid-cols-3">
              {features.map(({ icon: Icon, title, description }) => (
                <article key={title} className="border-t border-slate-200 pt-6 dark:border-slate-700">
                  <Icon aria-hidden="true" className="h-6 w-6 text-blue-600 dark:text-blue-400" />
                  <h3 className="mt-5 text-lg font-semibold">{title}</h3>
                  <p className="mt-2 text-sm leading-7 text-slate-600 dark:text-slate-300">{description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
        <section className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-6 px-6 py-16 lg:px-10">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">Ready to get started?</h2>
            <p className="mt-2 text-slate-600 dark:text-slate-300">Sign in and create your first project.</p>
          </div>
          <Link href="/sign-in" className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700">
            Sign in <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </section>
      </main>
      <footer className="border-t border-slate-200 dark:border-white/10">
        <div className="mx-auto max-w-7xl px-6 py-6 text-sm text-slate-500 dark:text-slate-400 lg:px-10">CloudBlueprint · Azure infrastructure, with your team.</div>
      </footer>
    </div>
  )
}
