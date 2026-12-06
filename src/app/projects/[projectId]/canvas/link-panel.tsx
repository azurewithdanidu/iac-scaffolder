'use client'

import { useEffect, useState } from 'react'
import { ArrowRight, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { ModuleSchema } from '@/lib/avm/schema'
import { privateLinkServices, ruleInfo, type LinkOption } from '@/lib/canvas/links'
import type { CanvasLink, CanvasModel } from '@/lib/canvas/model'
import type { CanvasIssue } from '@/lib/canvas/validate'

const privilegedRoles = new Set(['Owner', 'Contributor', 'User Access Administrator', 'Role Based Access Control Administrator'])

function TextSetting({ id, label, value, placeholder, hint, onCommit }: { id: string; label: string; value: string; placeholder?: string; hint?: string; onCommit: (value: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium">{label}</label>
      <Input id={id} value={text} placeholder={placeholder} onChange={event => setText(event.target.value)} onBlur={() => onCommit(text.trim())} onKeyDown={event => { if (event.key === 'Enter') onCommit(text.trim()) }} />
      {hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>}
    </div>
  )
}

function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: Array<[T, string]>; value: T; onChange: (value: T) => void }) {
  return (
    <div>
      <p className="mb-1 text-xs font-medium">{label}</p>
      <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
        {options.map(([option, text]) => (
          <button key={option} type="button" aria-pressed={value === option} onClick={() => onChange(option)}
            className={`rounded-md border px-2.5 py-1 text-xs ${value === option ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 hover:border-blue-400 dark:border-slate-600'}`}>{text}</button>
        ))}
      </div>
    </div>
  )
}

export function LinkPanel({ link, model, parameterFileName, alternatives, schemaFor, issues, onChange, onChangeRule, onRemove, onClose, onNeedDnsVersion }: {
  link: CanvasLink
  model: CanvasModel
  parameterFileName?: string
  alternatives: LinkOption[]
  schemaFor: (resourceId: string) => ModuleSchema | undefined
  issues: CanvasIssue[]
  onChange: (link: CanvasLink) => void
  onChangeRule: (option: LinkOption) => void
  onRemove: () => void
  onClose: () => void
  onNeedDnsVersion: () => void
}) {
  const source = model.resources.find(resource => resource.id === link.source)
  const target = model.resources.find(resource => resource.id === link.target)
  const network = link.rule === 'private-endpoint' || link.rule === 'vnet-integration' ? target : undefined
  const subnetsValue = network?.params.subnets
  const existingSubnets = subnetsValue?.mode === 'value' && Array.isArray(subnetsValue.value)
    ? subnetsValue.value.flatMap(item => item && typeof item === 'object' && !Array.isArray(item) && typeof item.name === 'string' ? [item.name] : [])
    : []
  const linkSubnets = model.links.flatMap(item => item.id !== link.id && (item.rule === 'private-endpoint' || item.rule === 'vnet-integration') && item.target === link.target && item.settings.subnet.addressPrefix ? [item.settings.subnet.name] : [])
  const knownSubnets = Array.from(new Set([...existingSubnets, ...linkSubnets]))

  const subnetEditor = (link.rule === 'private-endpoint' || link.rule === 'vnet-integration') && (
    <fieldset className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
      <legend className="px-1 text-xs font-semibold">Subnet in {link.target}</legend>
      {knownSubnets.length > 0 && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Use an existing subnet">
          {knownSubnets.map(name => (
            <button key={name} type="button" aria-pressed={link.settings.subnet.name === name && !link.settings.subnet.addressPrefix}
              onClick={() => onChange({ ...link, settings: { ...link.settings, subnet: { name } } } as CanvasLink)}
              className={`rounded-md border px-2 py-1 font-mono text-[11px] ${link.settings.subnet.name === name && !link.settings.subnet.addressPrefix ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 dark:border-slate-600'}`}>{name}</button>
          ))}
        </div>
      )}
      <TextSetting id="link-subnet-name" label="Subnet name" value={link.settings.subnet.name}
        onCommit={name => onChange({ ...link, settings: { ...link.settings, subnet: { ...link.settings.subnet, name } } } as CanvasLink)} />
      <TextSetting id="link-subnet-prefix" label="Address range for a new subnet" value={link.settings.subnet.addressPrefix ?? ''} placeholder="10.0.1.0/24"
        hint={link.rule === 'vnet-integration' ? 'Leave empty to use an existing subnet. The subnet is delegated to App Service.' : 'Leave empty to use an existing subnet with this name.'}
        onCommit={prefix => onChange({ ...link, settings: { ...link.settings, subnet: { name: link.settings.subnet.name, ...(prefix ? { addressPrefix: prefix } : {}) } } } as CanvasLink)} />
    </fieldset>
  )

  let settings: React.ReactNode = null
  if (link.rule === 'private-endpoint' && source) {
    const services = privateLinkServices[source.module]
    const zoneFor = (service?: string) => service && services?.[service]
    const setDns = (mode: 'create' | 'existing' | 'none') => {
      if (mode === 'create') {
        const zone = zoneFor(link.settings.service)
        if (!zone) return
        onNeedDnsVersion()
        onChange({ ...link, settings: { ...link.settings, dns: { mode: 'create', zone } } })
      } else if (mode === 'existing') onChange({ ...link, settings: { ...link.settings, dns: { mode: 'existing', zoneResourceId: link.settings.dns.mode === 'existing' ? link.settings.dns.zoneResourceId : '' } } })
      else onChange({ ...link, settings: { ...link.settings, dns: { mode: 'none' } } })
    }
    settings = (
      <>
        {services ? (
          <Choice label="Service" value={link.settings.service ?? ''} options={Object.keys(services).map(service => [service, service] as [string, string])}
            onChange={service => onChange({ ...link, settings: { ...link.settings, service, dns: link.settings.dns.mode === 'create' ? { mode: 'create', zone: services[service] } : link.settings.dns } })} />
        ) : (
          <TextSetting id="link-service" label="Private link group ID (service)" value={link.settings.service ?? ''} placeholder="e.g. namespace" hint="Check the service documentation for its private link group ID."
            onCommit={service => onChange({ ...link, settings: { ...link.settings, ...(service ? { service } : { service: undefined }) } } as CanvasLink)} />
        )}
        {subnetEditor}
        <Choice label="Private DNS" value={link.settings.dns.mode}
          options={[...(zoneFor(link.settings.service) ? [['create', 'Create zone'] as ['create', string]] : []), ['existing', 'Use existing zone'], ['none', 'No DNS']]}
          onChange={setDns} />
        {link.settings.dns.mode === 'create' && <p className="text-xs text-slate-600 dark:text-slate-400">Creates <span className="font-mono">{link.settings.dns.zone}</span> and links it to {link.target}. Endpoints that use the same zone share it.</p>}
        {link.settings.dns.mode === 'existing' && (
          <TextSetting id="link-zone" label="Private DNS zone resource ID" value={link.settings.dns.zoneResourceId}
            onCommit={zoneResourceId => onChange({ ...link, settings: { ...link.settings, dns: { mode: 'existing', zoneResourceId } } })} />
        )}
        {link.settings.dns.mode === 'none' && <p className="text-xs text-amber-700 dark:text-amber-400">Without private DNS, clients may still resolve the public endpoint.</p>}
        {schemaFor(link.source)?.parameters.some(parameter => parameter.name === 'publicNetworkAccess') && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={link.settings.disablePublicAccess} onChange={event => onChange({ ...link, settings: { ...link.settings, disablePublicAccess: event.target.checked } })} className="rounded" />
            Disable public network access
          </label>
        )}
      </>
    )
  } else if (link.rule === 'vnet-integration') {
    settings = subnetEditor
  } else if (link.rule === 'diagnostic-settings') {
    settings = (
      <div className="space-y-2">
        {([['allLogs', 'Send all logs'], ['allMetrics', 'Send all metrics']] as const).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={link.settings[key]} onChange={event => onChange({ ...link, settings: { ...link.settings, [key]: event.target.checked } })} className="rounded" />
            {label}
          </label>
        ))}
        <p className="text-[11px] text-slate-500">Some resources do not offer every category. The Bicep check reports problems before you save.</p>
      </div>
    )
  } else if (link.rule === 'role-assignment') {
    const roles = schemaFor(link.target)?.roles ?? [link.settings.role]
    settings = (
      <div>
        <label htmlFor="link-role" className="mb-1 block text-xs font-medium">Role on {link.target}</label>
        <select id="link-role" value={link.settings.role} onChange={event => onChange({ ...link, settings: { ...link.settings, role: event.target.value } })}
          className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-950">
          {(roles.includes(link.settings.role) ? roles : [link.settings.role, ...roles]).map(role => <option key={role} value={role}>{role}</option>)}
        </select>
        <p className="mt-1 text-[11px] text-slate-500">Roles are those this module accepts by name.</p>
        {privilegedRoles.has(link.settings.role) && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">This is a privileged role. Prefer the least access the app needs.</p>}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="font-semibold">{ruleInfo[link.rule].label}</h4>
          <p className="mt-1 flex items-center gap-1 font-mono text-xs text-slate-500">{link.source} <ArrowRight aria-hidden="true" className="h-3 w-3" /> {link.target}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close link settings" className="rounded p-1 hover:bg-slate-200 dark:hover:bg-slate-800"><X className="h-4 w-4" /></button>
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-400">{ruleInfo[link.rule].description}</p>
      {parameterFileName && link.rule !== 'diagnostic-settings' && <p className="rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-100">Subnet, service and role values are for the parameter file <strong>{parameterFileName}</strong>.</p>}
      {alternatives.length > 1 && (
        <Choice label="Link type" value={link.rule} options={alternatives.map(option => [option.rule, ruleInfo[option.rule].label] as [CanvasLink['rule'], string])}
          onChange={rule => { const option = alternatives.find(item => item.rule === rule); if (option && rule !== link.rule) onChangeRule(option) }} />
      )}
      {settings}
      {issues.length > 0 && <ul className="space-y-1">{issues.map((issue, index) => <li key={index} className="text-xs font-medium text-red-700 dark:text-red-400">{issue.message}</li>)}</ul>}
      <Button type="button" variant="outline" onClick={onRemove} className="w-full text-red-700 dark:text-red-400"><Trash2 className="mr-2 h-4 w-4" /> Remove link</Button>
    </div>
  )
}
