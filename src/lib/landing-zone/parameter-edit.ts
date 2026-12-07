import { renderValue } from '../canvas/generate'
import { parseBicepParam } from '../canvas/bicepparam'
import { jsonValueSchema, type JsonValue } from '../canvas/model'

export interface ParameterEdit { name: string; value: JsonValue }
export type EditResult = { ok: true; text: string } | { ok: false; error: string }

const kindOf = (value: JsonValue) => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
const same = (left: JsonValue | undefined, right: JsonValue | undefined) => JSON.stringify(left) === JSON.stringify(right)

// Replaces the value of existing `param name = <literal>` lines and nothing else: comments, order, `using` and every other line stay as
// they are. A parameter file is code that a pipeline runs, so only plain values of parameters that already exist can change. The result
// is parsed again to prove that only the requested values differ.
export function applyParameterEdits(text: string, edits: ParameterEdit[]): EditResult {
  const before = parseBicepParam(text)
  const names = new Set<string>()
  for (const edit of edits) {
    if (names.has(edit.name)) return { ok: false, error: `${edit.name} is changed more than once.` }
    names.add(edit.name)
    const unsupported = before.unsupported.find(item => item.name === edit.name)
    if (unsupported) return { ok: false, error: `${edit.name} ${unsupported.reason}, so it cannot be edited here.` }
    if (!(edit.name in before.params)) return { ok: false, error: `${edit.name} is not set in this file. Only values that are already set can be changed.` }
    if (!jsonValueSchema.safeParse(edit.value).success) return { ok: false, error: `${edit.name} has a value that cannot be written.` }
    const current = before.params[edit.name]
    // A value keeps its kind (text stays text); only a parameter that is null today can take any value.
    if (current !== null && kindOf(current) !== kindOf(edit.value)) return { ok: false, error: `${edit.name} must stay ${kindOf(current) === 'number' ? 'a whole number' : kindOf(current) === 'boolean' ? 'true or false' : `a ${kindOf(current)}`}.` }
  }
  let next = text
  for (const edit of [...edits].sort((left, right) => before.ranges[right.name].start - before.ranges[left.name].start)) {
    const { start, end } = before.ranges[edit.name]
    next = `${next.slice(0, start)}${renderValue(edit.value)}${next.slice(end)}`
  }
  const after = parseBicepParam(next)
  const changed = new Set(edits.map(edit => edit.name))
  const intact = after.using === before.using
    && same(Object.keys(after.params).sort() as unknown as JsonValue, Object.keys(before.params).sort() as unknown as JsonValue)
    && JSON.stringify(after.unsupported) === JSON.stringify(before.unsupported)
    && Object.keys(before.params).every(name => changed.has(name) ? same(after.params[name], edits.find(edit => edit.name === name)?.value) : same(after.params[name], before.params[name]))
  return intact ? { ok: true, text: next } : { ok: false, error: 'The change could not be applied safely to this file.' }
}
