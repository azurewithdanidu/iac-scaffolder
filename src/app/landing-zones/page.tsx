import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/app-shell'
import { getCurrentIdentity } from '@/lib/auth'
import { getProjectStore } from '@/lib/project-store'

export const dynamic = 'force-dynamic'

export default async function LandingZonesPage() {
  const user = await getCurrentIdentity()
  if (!user) redirect('/sign-in')
  const landingZones = getProjectStore().landingZones(user.id)
  if (landingZones.length === 1) redirect(`/landing-zones/${landingZones[0].id}`)
  return (
    <AppShell>
      <main className="max-w-3xl px-6 py-8 lg:px-8">
        <h1 className="text-3xl font-semibold tracking-tight">Landing zone</h1>
        {landingZones.length === 0 ? (
          <p className="mt-3 text-slate-600 dark:text-slate-300">You do not have access to a landing zone. An organization owner links the landing zone repository from the organization page and adds the people who can use it.</p>
        ) : (
          <ul className="mt-5 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
            {landingZones.map(item => (
              <li key={item.id}><Link href={`/landing-zones/${item.id}`} className="block px-5 py-4 hover:bg-slate-50 dark:hover:bg-slate-800"><span className="font-medium text-blue-700 dark:text-blue-400">{item.name}</span><span className="block text-xs text-slate-500">{item.organizationName}</span></Link></li>
            ))}
          </ul>
        )}
      </main>
    </AppShell>
  )
}
