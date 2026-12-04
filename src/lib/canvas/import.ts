import { managedModules } from '../iac-builder'
import { modulePathPattern, versionPattern } from '../avm/schema'
import { emptyCanvas, identifierSchema, type CanvasModel, type CanvasResource } from './model'

export const gridPosition = (index: number) => ({ x: 80 + (index % 3) * 340, y: 80 + Math.floor(index / 3) * 200 })

export function importBicep(source: string): { model: CanvasModel; imported: number } {
  const model = emptyCanvas()
  let remaining = source
  for (const managed of managedModules(source)) {
    const match = /^br\/public:(avm\/[a-z0-9/-]+):(\d+\.\d+\.\d+)$/.exec(managed.reference)
    if (!match || !modulePathPattern.test(match[1]) || !versionPattern.test(match[2]) || !identifierSchema.safeParse(managed.symbol).success) continue
    const block = Array.from(remaining.matchAll(/^\/\/ CloudBlueprint module (.+)\n[\s\S]*?^\/\/ End CloudBlueprint module\n/gm))
      .find(item => item[1].includes(`"symbol":${JSON.stringify(managed.symbol)}`))
    if (!block) continue
    remaining = remaining.replace(block[0], '')
    const resource: CanvasResource = {
      id: managed.symbol,
      module: match[1],
      version: match[2],
      deploymentName: managed.deploymentName,
      position: gridPosition(model.resources.length),
      params: Object.fromEntries(managed.parameters.map(parameter => [parameter.name, { mode: 'expression' as const, expression: parameter.expression }])),
    }
    model.resources.push(resource)
  }
  model.customCode = remaining.replace(/\n{3,}/g, '\n\n').trim()
  if (model.customCode) model.customPosition = gridPosition(model.resources.length)
  return { model, imported: model.resources.length }
}
