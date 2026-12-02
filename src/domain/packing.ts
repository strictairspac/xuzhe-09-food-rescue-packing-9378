import type { BoxCategory, BoxSpec, Item, PackLine, PackingPlan, Parameters, UnmetDemand } from '../core/types'

export const COLD_BOX_ID = 'BOX-COLD'
export const AMBIENT_BOX_ID = 'BOX-AMBIENT'

/** 与演算页面一致的整数化口径：参数（L）换算 mL 后四舍五入。 */
export function roundMl(value: unknown): number {
  return Math.max(0, Math.round(Number(value) || 0))
}

/** 每份所需毫升向上取整。 */
export function unitMl(item: Item): number {
  return Math.max(0, Math.ceil(Number(item.values.volume) || 0))
}

/** 演示资料中只有鲜奶走保冷箱，其余密封品类走常温箱。 */
export function boxCategoryOf(kind: unknown): BoxCategory {
  return kind === '鲜奶' ? 'cold' : 'ambient'
}

export function boxIdOf(kind: unknown): string {
  return boxCategoryOf(kind) === 'cold' ? COLD_BOX_ID : AMBIENT_BOX_ID
}

/**
 * 由演算参数派生本次配箱使用的两只箱：
 * 一只保冷箱（cold L）与一只常温箱（ambient L），每箱扣除操作留空 reserve L。
 * 与旧 evaluate 的容量口径保持一致。
 */
export function buildBoxes(parameters: Parameters): BoxSpec[] {
  const headroomMl = roundMl(Number(parameters.reserve) * 1000)
  const coldCapacityMl = roundMl(Number(parameters.cold) * 1000)
  const ambientCapacityMl = roundMl(Number(parameters.ambient) * 1000)
  return [
    {
      id: COLD_BOX_ID,
      code: 'C-01',
      label: '保冷箱',
      category: 'cold',
      capacityMl: coldCapacityMl,
      headroomMl,
      usableMl: Math.max(0, coldCapacityMl - headroomMl),
    },
    {
      id: AMBIENT_BOX_ID,
      code: 'A-01',
      label: '常温箱',
      category: 'ambient',
      capacityMl: ambientCapacityMl,
      headroomMl,
      usableMl: Math.max(0, ambientCapacityMl - headroomMl),
    },
  ]
}

interface SupplyRecord {
  item: Item
  units: number
  millilitres: number
  time: number
  kind: string
}

interface RequestRecord {
  item: Item
  units: number
  time: number
  priority: number
  kind: string
}

/**
 * 结构化配对装箱：规则与 domain/analysis.ts 的浏览器演算完全一致——
 * 同类物资按剩余提取时间从短到长排序；需求先按紧急度再按提货时刻处理；
 * 类目必须匹配；常温与保冷容积分开计量；每份毫升向上取整；
 * 供货截止早于提货时刻的批次不进入配对。
 * 输出显式箱位分配行，供签发接力单与后续改派使用。
 */
export function buildPackingPlan(items: Item[], parameters: Parameters): PackingPlan {
  const boxes = buildBoxes(parameters)
  const freeMl: Record<BoxCategory, number> = {
    cold: boxes[0].usableMl,
    ambient: boxes[1].usableMl,
  }

  const records = items.map(item => ({
    item,
    units: Math.max(0, Math.round(Number(item.values.count) || 0)),
    millilitres: unitMl(item),
    time: roundMl(item.values.time),
    priority: Math.max(0, Math.round(Number(item.values.priority) || 0)),
    kind: String(item.values.kind ?? ''),
  }))

  const supply: SupplyRecord[] = records
    .filter(({ item, millilitres }) => item.values.role === '供货' && millilitres > 0)
    .map(({ item, units, millilitres, time, kind }) => ({ item, units, millilitres, time, kind }))
    .sort((a, b) => a.time - b.time || a.item.id.localeCompare(b.item.id))

  const requests: RequestRecord[] = records
    .filter(({ item }) => item.values.role === '提货')
    .map(({ item, units, time, priority, kind }) => ({ item, units, time, priority, kind }))
    .sort((a, b) => b.priority - a.priority || a.time - b.time || a.item.id.localeCompare(b.item.id))

  const lines: PackLine[] = []
  const unmet: UnmetDemand[] = []

  for (const request of requests) {
    const category = boxCategoryOf(request.kind)
    const boxId = category === 'cold' ? COLD_BOX_ID : AMBIENT_BOX_ID
    let remaining = request.units

    for (const batch of supply) {
      if (!remaining || !batch.units || batch.time < request.time || batch.kind !== request.kind) continue
      const free = freeMl[category]
      const take = Math.min(remaining, batch.units, Math.floor(free / batch.millilitres))
      if (!take) continue

      remaining -= take
      batch.units -= take
      freeMl[category] -= take * batch.millilitres

      lines.push({
        id: `L-${request.item.id}-${batch.item.id}`,
        boxId,
        category,
        requestId: request.item.id,
        requestName: request.item.name,
        requestTime: request.time,
        priority: request.priority,
        supplyId: batch.item.id,
        supplyName: batch.item.name,
        kind: batch.kind,
        units: take,
        mlPerUnit: batch.millilitres,
        volumeMl: take * batch.millilitres,
        supplyDeadline: batch.time,
        source: 'original',
        placement: 'kept',
      })
    }

    if (remaining > 0) {
      unmet.push({
        requestId: request.item.id,
        requestName: request.item.name,
        kind: request.kind,
        missing: remaining,
        time: request.time,
        priority: request.priority,
      })
    }
  }

  return { boxes, lines, unmet, parameters: { ...parameters } }
}

/** 统计一组行在各箱中的占位容积（mL）。 */
export function occupancyByBox(lines: PackLine[], boxIds: string[]): Record<string, number> {
  const occupancy: Record<string, number> = {}
  for (const id of boxIds) occupancy[id] = 0
  for (const line of lines) {
    occupancy[line.boxId] = (occupancy[line.boxId] ?? 0) + line.volumeMl
  }
  return occupancy
}

export function sumUnits(lines: PackLine[], predicate?: (line: PackLine) => boolean): number {
  return lines.reduce((total, line) => total + (predicate ? (predicate(line) ? line.units : 0) : line.units), 0)
}

export function formatLitres(ml: number): string {
  return `${(ml / 1000).toFixed(2)} L`
}
