'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { ModuleParameter, ModuleSchema } from '@/lib/avm/schema'
import type { CanvasResource, JsonValue, ParameterValue, ResourceOutput } from '@/lib/canvas/model'
import { resourceSymbol, secureEnvironmentName } from '@/lib/canvas/parameters'
import type { CanvasIssue } from '@/lib/canvas/validate'
import { moduleIcon } from './icons'

const mergedByLinks = new Set(['privateEndpoints', 'roleAssignments', 'subnets', 'managedIdentities'])
const badge: Record<ModuleParameter['requirement'], string> = {
  required: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
  conditional: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  optional: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
}

function describeDefault(value: unknown): string {
  if (typeof value === 'string' && value.startsWith('[')) return 'set by an Azure expression'
  const text = JSON.stringify(value)
  return text && text.length <= 60 ? text : 'set by the module'
}

function Field({ parameter, value, managedBy, issue, secureVariable, onChange }: {
  parameter: ModuleParameter
  value: ParameterValue | undefined
  // Set when parameter files are on: the environment variable that supplies a secure value.
  secureVariable?: string
  managedBy?: string
  issue?: string
  onChange: (value: ParameterValue | undefined) => void
}) {
  const emitted = useRef<ParameterValue | undefined | null>(null)
  const emit = (next: ParameterValue | undefined) => { emitted.current = next; onChange(next) }
  const structured = parameter.type === 'array' || parameter.type === 'object'
  const [text, setText] = useState('')
  const [textError, setTextError] = useState('')
  const [expressionChosen, setExpressionChosen] = useState(value?.mode === 'expression')
  const secureMode = value?.mode === 'secure'
  const canBeSecure = parameter.secure && !!secureVariable
  const expressionMode = !secureMode && (expressionChosen || (parameter.secure && !canBeSecure))
  const id = `param-${parameter.name}`

  useEffect(() => {
    if (emitted.current !== null && value === emitted.current) return
    if (value) setExpressionChosen(value.mode === 'expression')
    setText(value?.mode === 'expression' ? value.expression : value?.mode === 'value' ? (structured ? JSON.stringify(value.value, null, 2) : String(value.value ?? '')) : '')
    setTextError('')
  }, [value, structured])

  const locked = managedBy && !mergedByLinks.has(parameter.name)
  const setValue = (next: JsonValue) => emit({ mode: 'value', value: next })

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="font-mono text-sm font-semibold">{parameter.name}</label>
        <span className={`rounded px-1.5 text-[10px] font-semibold uppercase ${badge[parameter.requirement]}`}>{parameter.requirement}</span>
        {parameter.secure && <span className="rounded bg-purple-100 px-1.5 text-[10px] font-semibold uppercase text-purple-800">secure</span>}
        <span className="text-[11px] text-slate-500">{parameter.type}</span>
        {value && !locked && <button type="button" onClick={() => emit(undefined)} className="ml-auto rounded p-0.5 text-slate-400 hover:text-red-600" aria-label={`Clear ${parameter.name}`}><X className="h-3.5 w-3.5" /></button>}
      </div>
      {parameter.description && <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{parameter.description}</p>}
      {managedBy && <p className="mt-2 rounded bg-blue-50 px-2 py-1 text-xs text-blue-800 dark:bg-blue-950 dark:text-blue-200">{locked ? `Set by ${managedBy} link.` : `${managedBy} link adds entries to this value.`}</p>}
      {!locked && (
        <div className="mt-2 space-y-2">
          {canBeSecure && (
            <div className="inline-flex rounded-md bg-slate-100 p-0.5 text-xs dark:bg-slate-800" role="group" aria-label={`${parameter.name} input mode`}>
              {(['secure', 'expression'] as const).map(mode => (
                <button key={mode} type="button" aria-pressed={(mode === 'secure') === secureMode}
                  onClick={() => {
                    if (mode === 'secure') { setExpressionChosen(false); setText(''); emit({ mode: 'secure', type: parameter.type === 'object' ? 'object' : 'string' }) }
                    else if (secureMode) { setExpressionChosen(true); setText(''); emit(undefined) }
                  }}
                  className={`rounded px-2 py-0.5 ${(mode === 'secure') === secureMode ? 'bg-white font-medium shadow-sm dark:bg-slate-950' : 'text-slate-600 dark:text-slate-300'}`}>
                  {mode === 'secure' ? 'Secure parameter' : 'Bicep expression'}
                </button>
              ))}
            </div>
          )}
          {secureMode && <p className="rounded bg-purple-50 px-2 py-1 text-xs text-purple-900 dark:bg-purple-950 dark:text-purple-200">No value is stored. Each parameter file reads it from the environment variable <span className="font-mono">{secureVariable}</span> when you deploy.</p>}
          {!parameter.secure && (
            <div className="inline-flex rounded-md bg-slate-100 p-0.5 text-xs dark:bg-slate-800" role="group" aria-label={`${parameter.name} input mode`}>
              {(['value', 'expression'] as const).map(mode => (
                <button key={mode} type="button" aria-pressed={(mode === 'expression') === expressionMode}
                  onClick={() => {
                    if (mode === 'expression' && !expressionMode) {
                      const converted = value?.mode === 'value' && typeof value.value === 'string' && value.value ? `'${value.value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$\{/g, '\\${')}'` : ''
                      setExpressionChosen(true)
                      setText(converted)
                      emit(converted ? { mode: 'expression', expression: converted } : undefined)
                    }
                    if (mode === 'value' && expressionMode) { setExpressionChosen(false); setText(''); emit(undefined) }
                  }}
                  className={`rounded px-2 py-0.5 ${(mode === 'expression') === expressionMode ? 'bg-white font-medium shadow-sm dark:bg-slate-950' : 'text-slate-600 dark:text-slate-300'}`}>
                  {mode === 'value' ? 'Value' : 'Bicep expression'}
                </button>
              ))}
            </div>
          )}
          {secureMode ? null : expressionMode ? (
            <Input id={id} className="font-mono text-xs" placeholder={parameter.secure ? 'e.g. adminPassword or kv.getSecret(\'name\')' : "e.g. resourceGroup().location or 'value'"} value={text}
              onChange={event => { setText(event.target.value); emit(event.target.value.trim() ? { mode: 'expression', expression: event.target.value.replace(/[\r\n]/g, ' ') } : undefined) }} />
          ) : parameter.allowedValues && parameter.allowedValues.length <= 6 ? (
            <div className="flex flex-wrap gap-1" role="group" aria-label={parameter.name}>
              {parameter.allowedValues.map(option => {
                const selected = value?.mode === 'value' && value.value === option
                return <button key={String(option)} type="button" aria-pressed={selected} onClick={() => selected ? emit(undefined) : setValue(option)}
                  className={`rounded-md border px-2 py-1 text-xs ${selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 hover:border-blue-400 dark:border-slate-600'}`}>{String(option)}</button>
              })}
            </div>
          ) : parameter.allowedValues ? (
            <select id={id} value={value?.mode === 'value' ? String(value.value) : ''} onChange={event => {
              const option = parameter.allowedValues?.find(item => String(item) === event.target.value)
              emit(option === undefined ? undefined : { mode: 'value', value: option })
            }} className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-950">
              <option value="">Module default</option>
              {parameter.allowedValues.map(option => <option key={String(option)} value={String(option)}>{String(option)}</option>)}
            </select>
          ) : parameter.type === 'bool' ? (
            <div className="flex gap-1" role="group" aria-label={parameter.name}>
              {([['Default', undefined], ['On', true], ['Off', false]] as const).map(([label, option]) => {
                const selected = option === undefined ? value === undefined : value?.mode === 'value' && value.value === option
                return <button key={label} type="button" aria-pressed={selected} onClick={() => option === undefined ? emit(undefined) : setValue(option)}
                  className={`rounded-md border px-2.5 py-1 text-xs ${selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 dark:border-slate-600'}`}>{label}</button>
              })}
            </div>
          ) : structured ? (
            <>
              <textarea id={id} rows={Math.min(10, Math.max(3, text.split('\n').length))} spellCheck={false} value={text}
                placeholder={parameter.type === 'array' ? '[\n  "value"\n]' : '{\n  "key": "value"\n}'}
                onChange={event => {
                  setText(event.target.value)
                  if (!event.target.value.trim()) { setTextError(''); emit(undefined); return }
                  try {
                    const parsed = JSON.parse(event.target.value)
                    if (parameter.type === 'array' ? !Array.isArray(parsed) : (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))) throw new Error()
                    setTextError('')
                    setValue(parsed)
                  } catch {
                    setTextError(`Enter a valid JSON ${parameter.type === 'array' ? 'list' : 'object'}. The last valid value is kept.`)
                  }
                }}
                className="w-full rounded-md border border-slate-300 bg-white p-2 font-mono text-xs dark:border-slate-600 dark:bg-slate-950" />
              {textError && <p className="text-xs text-amber-700 dark:text-amber-400">{textError}</p>}
            </>
          ) : (
            <Input id={id} type={parameter.type === 'int' ? 'number' : 'text'} value={text} placeholder={parameter.hasDefault ? `Default: ${describeDefault(parameter.defaultValue)}` : ''}
              onChange={event => {
                setText(event.target.value)
                if (event.target.value === '') return emit(undefined)
                if (parameter.type === 'int') {
                  const number = Number(event.target.value)
                  if (Number.isSafeInteger(number)) setValue(number)
                } else setValue(event.target.value)
              }} />
          )}
          {parameter.hasDefault && !value && <p className="text-[11px] text-slate-500">Not set. Uses the module default ({describeDefault(parameter.defaultValue)}).</p>}
        </div>
      )}
      {issue && <p className="mt-2 text-xs font-medium text-red-700 dark:text-red-400">{issue}</p>}
    </div>
  )
}

export function ResourceForm({ resource, resourceGroups, onResourceGroup, parametersEnabled, parameterFileName, schema, schemaError, versions, issues, managed, onChange, onOutputs, onRename, onVersion, onRemove, onClose, onRetrySchema }: {
  resource: CanvasResource
  resourceGroups?: Array<{ id: string; name: string }>
  onResourceGroup: (id: string) => void
  parametersEnabled: boolean
  parameterFileName?: string
  onOutputs: (outputs: ResourceOutput[]) => void
  schema?: ModuleSchema
  schemaError?: string
  versions: string[] | null
  issues: CanvasIssue[]
  managed: Map<string, string>
  onChange: (params: CanvasResource['params']) => void
  onRename: (id: string, deploymentName: string) => string | null
  onVersion: (version: string) => void
  onRemove: () => void
  onClose: () => void
  onRetrySchema: () => void
}) {
  const [name, setName] = useState(resource.id)
  const [deploymentName, setDeploymentName] = useState(resource.deploymentName)
  const [nameError, setNameError] = useState('')
  const [filter, setFilter] = useState('')
  const Icon = moduleIcon(resource.module)
  useEffect(() => { setName(resource.id); setDeploymentName(resource.deploymentName); setNameError('') }, [resource.id, resource.deploymentName])

  const issueFor = useMemo(() => new Map(issues.flatMap(issue => issue.parameter ? [[issue.parameter, issue.message] as const] : [])), [issues])
  const primary = schema?.parameters.filter(parameter => parameter.requirement !== 'optional') ?? []
  const optional = schema?.parameters.filter(parameter => parameter.requirement === 'optional' &&
    (!filter || `${parameter.name} ${parameter.description}`.toLowerCase().includes(filter.toLowerCase()))) ?? []
  const setOptionalCount = schema?.parameters.filter(parameter => parameter.requirement === 'optional' && resource.params[parameter.name]).length ?? 0
  const update = (parameter: string, value: ParameterValue | undefined) => {
    const next = { ...resource.params }
    if (value) next[parameter] = value
    else delete next[parameter]
    onChange(next)
  }
  const latest = versions?.[0]
  const secureVariable = (parameter: ModuleParameter) => parametersEnabled && parameter.secure ? secureEnvironmentName(resourceSymbol(resource.id, parameter.name)) : undefined
  const selectedOutputs = new Set((resource.outputs ?? []).map(output => output.name))
  const unknown = Object.keys(resource.params).filter(key => schema && !schema.parameters.some(parameter => parameter.name === key))
  const commitName = () => {
    if (name === resource.id && deploymentName === resource.deploymentName) return
    const error = onRename(name.trim(), deploymentName.trim())
    setNameError(error ?? '')
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-blue-50 p-2.5 text-blue-700"><Icon aria-hidden="true" className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <h4 className="font-semibold">{schema?.title ?? resource.module.split('/').pop()}</h4>
          <p className="truncate font-mono text-[11px] text-slate-500">{resource.module}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close configuration" className="rounded p-1 hover:bg-slate-200 dark:hover:bg-slate-800"><X className="h-4 w-4" /></button>
      </div>
      {schema?.description && <p className="text-xs text-slate-600 dark:text-slate-400">{schema.description}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <div><label htmlFor="resource-id" className="mb-1 block text-xs font-medium">Resource identifier</label>
          <Input id="resource-id" value={name} onChange={event => setName(event.target.value)} onBlur={commitName} onKeyDown={event => { if (event.key === 'Enter') commitName() }} /></div>
        <div><label htmlFor="resource-deployment" className="mb-1 block text-xs font-medium">Deployment name</label>
          <Input id="resource-deployment" value={deploymentName} onChange={event => setDeploymentName(event.target.value)} onBlur={commitName} onKeyDown={event => { if (event.key === 'Enter') commitName() }} /></div>
      </div>
      {nameError && <p role="alert" className="text-xs text-red-700 dark:text-red-400">{nameError}</p>}
      {resourceGroups && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label htmlFor="resource-group" className="font-medium">Resource group</label>
          <select id="resource-group" value={resource.resourceGroup ?? ''} onChange={event => onResourceGroup(event.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-950">
            <option value="" disabled>Choose a resource group</option>
            {resourceGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
          {resourceGroups.length === 0 && <span className="text-slate-500">Add one under Deployment scope.</span>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label htmlFor="resource-version" className="font-medium">Version</label>
        <select id="resource-version" value={resource.version} onChange={event => onVersion(event.target.value)} disabled={!versions}
          className="rounded-md border border-slate-300 bg-white px-2 py-1 dark:border-slate-600 dark:bg-slate-950">
          {(versions?.includes(resource.version) ? versions : [resource.version, ...(versions ?? [])]).map(version => <option key={version} value={version}>{version}{version === latest ? ' (latest)' : ''}</option>)}
        </select>
        {latest && latest !== resource.version && <button type="button" className="font-medium text-blue-700 hover:underline dark:text-blue-400" onClick={() => onVersion(latest)}>Update to {latest}</button>}
      </div>
      {!schema && !schemaError && <p role="status" className="text-sm text-slate-500">Loading parameters for version {resource.version}...</p>}
      {schemaError && <div role="alert" className="rounded-lg bg-red-50 p-3 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">{schemaError} <button type="button" className="font-medium underline" onClick={onRetrySchema}>Try again</button></div>}
      {unknown.length > 0 && (
        <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          These values are not parameters of version {resource.version}: {unknown.join(', ')}.{' '}
          <button type="button" className="font-medium underline" onClick={() => onChange(Object.fromEntries(Object.entries(resource.params).filter(([key]) => !unknown.includes(key))))}>Remove them</button>
        </div>
      )}
      {schema && parametersEnabled && parameterFileName && <p className="rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-100">Values shown are for the parameter file <strong>{parameterFileName}</strong>. Switch files with the tabs above the canvas.</p>}
      {schema && (
        <>
          <section aria-labelledby="required-heading" className="space-y-2">
            <h5 id="required-heading" className="text-sm font-semibold">Required and conditional</h5>
            {primary.length === 0 && <p className="text-xs text-slate-500">This module has no required parameters.</p>}
            {primary.map(parameter => <Field key={parameter.name} parameter={parameter} value={resource.params[parameter.name]} managedBy={managed.get(parameter.name)} issue={issueFor.get(parameter.name)} secureVariable={secureVariable(parameter)} onChange={value => update(parameter.name, value)} />)}
          </section>
          <details className="group" open={setOptionalCount > 0 && setOptionalCount < 4}>
            <summary className="cursor-pointer text-sm font-semibold">Advanced settings <span className="font-normal text-slate-500">({schema.parameters.length - primary.length}{setOptionalCount ? `, ${setOptionalCount} set` : ''})</span></summary>
            <Input aria-label="Filter advanced settings" placeholder="Filter settings" value={filter} onChange={event => setFilter(event.target.value)} className="mt-2" />
            <div className="mt-2 space-y-2">
              {optional.map(parameter => <Field key={parameter.name} parameter={parameter} value={resource.params[parameter.name]} managedBy={managed.get(parameter.name)} issue={issueFor.get(parameter.name)} secureVariable={secureVariable(parameter)} onChange={value => update(parameter.name, value)} />)}
            </div>
          </details>
          {parametersEnabled && schema.outputs.length > 0 && (
            <details open={selectedOutputs.size > 0}>
              <summary className="cursor-pointer text-sm font-semibold">Outputs <span className="font-normal text-slate-500">({selectedOutputs.size} of {schema.outputs.length} in the template)</span></summary>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Selected outputs are declared in <span className="font-mono">main.bicep</span> so other templates and pipelines can read them.</p>
              <ul className="mt-2 space-y-1">
                {schema.outputs.map(output => (
                  <li key={output.name}>
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={selectedOutputs.has(output.name)} className="rounded"
                        onChange={event => onOutputs(event.target.checked
                          ? [...(resource.outputs ?? []), { name: output.name, type: output.type, nullable: output.nullable }]
                          : (resource.outputs ?? []).filter(item => item.name !== output.name))} />
                      <span className="font-mono">{resource.id}{output.name.charAt(0).toUpperCase() + output.name.slice(1)}</span>
                      <span className="text-slate-500">{output.type}{output.nullable ? '?' : ''}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      <p className="text-[11px] text-slate-500">Values are written to the repository{parametersEnabled ? ' in the parameter files' : ''}. Never enter secrets; {parametersEnabled ? 'choose “Secure parameter” or' : 'use'} a Bicep expression that references Key Vault.</p>
      <Button type="button" variant="outline" onClick={onRemove} className="w-full text-red-700 dark:text-red-400"><Trash2 className="mr-2 h-4 w-4" /> Remove resource and its links</Button>
    </div>
  )
}
