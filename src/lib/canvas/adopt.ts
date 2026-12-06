import { parseBicepParam } from './bicepparam'
import type { CanvasModel, JsonValue } from './model'
import { addParameterSet, applySet, baseValues, matchesLeaf, setParameterValue, type DeclaredParameter } from './parameters'

export interface AdoptResult {
  model: CanvasModel
  // Parameters whose value changed.
  changed: string[]
  // Parameters in the file that were left alone, with the reason.
  ignored: Array<{ name: string; reason: string }>
}

// Pulls the values of a .bicepparam file that was edited outside CloudBlueprint into one parameter file of the design.
export function adoptParameterFile(model: CanvasModel, setId: string, text: string, declared: DeclaredParameter[]): AdoptResult {
  const parsed = parseBicepParam(text)
  const current = baseValues(applySet(model, setId))
  const bySymbol = new Map(declared.map(item => [item.symbol, item]))
  const changed: string[] = []
  const secure = new Set(declared.filter(item => item.secure).map(item => item.symbol))
  const ignored: AdoptResult['ignored'] = parsed.unsupported.filter(item => !secure.has(item.name)).map(item => ({ name: item.name, reason: `${item.reason}, which the canvas cannot edit` }))
  let next = model
  for (const [name, value] of Object.entries(parsed.params) as Array<[string, JsonValue]>) {
    const parameter = bySymbol.get(name)
    if (!parameter) { ignored.push({ name, reason: 'is not a parameter of this template' }); continue }
    if (parameter.secure) { ignored.push({ name, reason: 'is secure; its value is supplied when you deploy' }); continue }
    if (!matchesLeaf(value, parameter.type)) { ignored.push({ name, reason: `must be a ${parameter.type === 'int' ? 'whole number' : parameter.type === 'bool' ? 'true or false value' : parameter.type}` }); continue }
    if (JSON.stringify(current.get(parameter.key)?.value) === JSON.stringify(value)) continue
    next = setParameterValue(next, setId, parameter.key, value)
    changed.push(name)
  }
  return { model: next, changed, ignored }
}

// Adds a parameter file that exists in the repository but not in the design, starting from the primary file's values.
export function importParameterFile(model: CanvasModel, input: { name: string; text: string; declared: DeclaredParameter[]; reserved?: string[] }): AdoptResult & { id: string } {
  const added = addParameterSet(model, { name: input.name, reserved: input.reserved })
  return { ...adoptParameterFile(added.model, added.id, input.text, input.declared), id: added.id }
}
