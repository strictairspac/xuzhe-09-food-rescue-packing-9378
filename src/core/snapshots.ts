import { evaluate } from '../domain/analysis'
import { buildPackingPlan } from '../domain/packing'
import type { Item, Parameters, Snapshot } from './types'

export function createSnapshot(items: Item[], values: Parameters, scenario: string): Snapshot {
  const inputs = items.map(item => item.name + ' · ' + item.id)
  const itemIds = items.map(item => item.id)
  const parameters = { ...values }
  return {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    scenario, parameters, inputs, itemIds,
    result: evaluate(items, parameters),
    plan: buildPackingPlan(items, parameters),
  }
}
