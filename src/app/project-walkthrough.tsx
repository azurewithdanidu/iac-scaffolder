'use client'

import { useState } from 'react'
import Image from 'next/image'
import { Pause, Play } from 'lucide-react'

export function ProjectWalkthrough() {
  const [playing, setPlaying] = useState(false)

  return (
    <figure id="walkthrough" className="scroll-mt-6 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl shadow-slate-900/10 dark:border-white/10 dark:bg-slate-900 dark:shadow-black/30 sm:p-3">
      <div className="flex items-center justify-between gap-3 px-3 py-3">
        <div>
          <p className="text-sm font-semibold">Create your first project</p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">A quick walkthrough using example data</p>
        </div>
        <button type="button" onClick={() => setPlaying(current => !current)} aria-pressed={playing}
          className="inline-flex shrink-0 items-center gap-2 rounded-md border border-slate-200 px-3 py-2 text-xs font-semibold hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:hover:bg-slate-800">
          {playing ? <Pause aria-hidden="true" className="h-3.5 w-3.5" /> : <Play aria-hidden="true" className="h-3.5 w-3.5" />}
          {playing ? 'Pause walkthrough' : 'Play walkthrough'}
        </button>
      </div>
      <Image src={playing ? '/project-walkthrough.gif' : '/project-walkthrough.png'} width={840} height={536} unoptimized
        alt="Example CloudBlueprint project workspace" className="w-full rounded-lg border border-slate-200 dark:border-slate-700" />
      <figcaption className="px-3 py-3 text-xs leading-5 text-slate-500 dark:text-slate-400">
        Open Projects, choose New project, enter a name and description, then connect a repository from your new workspace.
      </figcaption>
    </figure>
  )
}
