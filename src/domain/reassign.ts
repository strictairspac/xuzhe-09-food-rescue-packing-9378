import type {
  PackLine, PackingPlan, PickupChange, RelayOrder, Reassignment,
  Result, Item, OrderCatalog, Snapshot,
} from '../core/types'
import {
  buildPackingPlan, boxCategoryOf, occupancyByBox, roundMl, sumUnits, unitMl,
} from './packing'

/** 从业务记录中抽取接力单自带的供货／需求目录快照。 */
export function buildCatalog(items: Item[]): OrderCatalog {
  return {
    supplies: items
      .filter(item => item.values.role === '供货')
      .map(item => ({
        id: item.id,
        name: item.name,
        kind: String(item.values.kind ?? ''),
        count: Math.max(0, Math.round(Number(item.values.count) || 0)),
        mlPerUnit: unitMl(item),
        deadline: roundMl(item.values.time),
      })),
    requests: items
      .filter(item => item.values.role === '提货')
      .map(item => ({
        id: item.id,
        name: item.name,
        kind: String(item.values.kind ?? ''),
        count: Math.max(0, Math.round(Number(item.values.count) || 0)),
        time: roundMl(item.values.time),
        priority: Math.max(0, Math.round(Number(item.values.priority) || 0)),
      })),
  }
}

export function makeOrderCode(at: string): string {
  const date = new Date(at)
  const ymd = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
  return `JL-${ymd}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`
}

/** 签发（或演练基线）时，把一次演算的结构化方案固化为接力单。 */
export function createRelayOrderFromRun(
  run: Snapshot,
  plan: PackingPlan,
  items: Item[],
  at: string,
  note: string,
): RelayOrder {
  return {
    id: crypto.randomUUID(),
    code: makeOrderCode(at),
    runId: run.id,
    at,
    scenario: run.scenario,
    parameters: { ...run.parameters },
    boxes: plan.boxes.map(box => ({ ...box })),
    lines: plan.lines.map(line => ({ ...line })),
    catalog: buildCatalog(items),
    unmet: plan.unmet.map(row => ({ ...row })),
    note,
    kind: 'original',
  }
}

/** 同一提货点的有效变更取最新一条（重复登记在 store 层为更新，引擎只认 revision）。 */
export function changeForRequest(changes: PickupChange[], requestId: string): PickupChange | undefined {
  return changes
    .filter(change => change.requestId === requestId)
    .sort((a, b) => a.revision - b.revision || a.createdAt.localeCompare(b.createdAt))
    .at(-1)
}

export interface RecomputeOutput {
  plan: PackingPlan
  occupancy: Record<string, number>
  usable: Record<string, number>
  pendingUnits: number
  stoppedUnits: number
  topupUnits: number
  unmetUnits: number
}

/**
 * 改派重算（纯函数，相同输入必得相同结果，行 id 稳定 → 重试不重复占位）。
 *
 * 规则：
 * 1. 原单箱内每行先按变更分类：无变更或改时后仍不早于供货期限 → kept，留在原箱；
 *    取消 → pending-unload(cancel)；改时晚于供货期限 → pending-unload(overdue)。
 * 2. 待卸行在卸箱登记前仍计入原箱占位，且绝不改投别的箱／别的点。
 * 3. 各箱剩余可装容积 = 可用容积 − 全部在单行（含待卸）体积。
 * 4. 用未领走的余货（批次总量 − 原单已占用份数）对仍有缺口的有效需求补配；
 *    类目匹配、每份毫升向上取整、容量向下取整、供货期限规则照旧。
 */
export function computeReassignment(order: RelayOrder, changes: PickupChange[]): RecomputeOutput {
  const applied = changes.filter(change => change.orderId === order.id)
  const boxes = order.boxes.map(box => ({ ...box }))
  const lines: PackLine[] = order.lines.map(line => ({ ...line }))

  // —— 第一步：逐行分类，原箱不动 ——
  for (const line of lines) {
    const change = changeForRequest(applied, line.requestId)
    if (!change) {
      line.placement = 'kept'
      continue
    }
    line.changeId = change.id
    if (change.kind === 'cancel') {
      line.placement = 'pending-unload'
      line.unloadReason = 'cancel'
      continue
    }
    const newTime = roundMl(change.newTime)
    if (line.supplyDeadline >= newTime) {
      // 仍能交接：货留在原箱，仅更新提货时刻。
      line.placement = 'kept'
      line.requestTime = newTime
      line.unloadReason = undefined
    } else {
      // 新提货时刻晚于供货期限 → 超期，转待卸。
      line.placement = 'pending-unload'
      line.unloadReason = 'overdue'
    }
  }

  const boxIds = boxes.map(box => box.id)
  const occupancy = occupancyByBox(lines, boxIds)
  const usable: Record<string, number> = {}
  for (const box of boxes) usable[box.id] = box.usableMl
  const freeMl: Record<string, number> = Object.fromEntries(
    boxes.map(box => [box.id, Math.max(0, box.usableMl - (occupancy[box.id] ?? 0))]),
  )

  // —— 第二步：未领走的余货池（原单所有行占用的批次份数都扣除，含待卸行） ——
  const surplus = new Map<string, number>()
  for (const supply of order.catalog.supplies) {
    const committed = order.lines
      .filter(line => line.supplyId === supply.id)
      .reduce((total, line) => total + line.units, 0)
    surplus.set(supply.id, Math.max(0, supply.count - committed))
  }

  // —— 第三步：重算后仍需满足的需求 ——
  const keptByRequest = new Map<string, number>()
  for (const line of lines) {
    if (line.placement === 'kept') {
      keptByRequest.set(line.requestId, (keptByRequest.get(line.requestId) ?? 0) + line.units)
    }
  }

  interface OutstandingNeed { requestId: string; name: string; kind: string; priority: number; time: number; missing: number }
  const needs: OutstandingNeed[] = []
  for (const request of order.catalog.requests) {
    const change = changeForRequest(applied, request.id)
    if (change?.kind === 'cancel') continue // 取消点整单停领，不再产生需求
    const time = change?.kind === 'reschedule' ? roundMl(change.newTime) : request.time
    const covered = keptByRequest.get(request.id) ?? 0
    const missing = Math.max(0, request.count - covered)
    if (missing > 0) {
      needs.push({ requestId: request.id, name: request.name, kind: request.kind, priority: request.priority, time, missing })
    }
  }
  needs.sort((a, b) => b.priority - a.priority || a.time - b.time || a.requestId.localeCompare(b.requestId))

  // —— 第四步：余货补配（期限与类目规则照旧） ——
  const topupLines: PackLine[] = []
  const residualUnmet: PackingPlan['unmet'] = []
  for (const need of needs) {
    let remaining = need.missing
    const boxId = boxCategoryOf(need.kind) === 'cold' ? 'BOX-COLD' : 'BOX-AMBIENT'
    const candidates = order.catalog.supplies
      .filter(supply => supply.kind === need.kind && supply.deadline >= need.time && (surplus.get(supply.id) ?? 0) > 0)
      .sort((a, b) => a.deadline - b.deadline || a.id.localeCompare(b.id))

    for (const supply of candidates) {
      if (remaining <= 0) break
      const pool = surplus.get(supply.id) ?? 0
      const fitByVolume = supply.mlPerUnit > 0 ? Math.floor((freeMl[boxId] ?? 0) / supply.mlPerUnit) : pool
      const take = Math.min(remaining, pool, fitByVolume)
      if (take <= 0) continue

      surplus.set(supply.id, pool - take)
      freeMl[boxId] -= take * supply.mlPerUnit
      occupancy[boxId] = (occupancy[boxId] ?? 0) + take * supply.mlPerUnit
      remaining -= take

      topupLines.push({
        id: `TOPUP-${need.requestId}-${supply.id}`,
        boxId,
        category: boxCategoryOf(need.kind),
        requestId: need.requestId,
        requestName: need.name,
        requestTime: need.time,
        priority: need.priority,
        supplyId: supply.id,
        supplyName: supply.name,
        kind: supply.kind,
        units: take,
        mlPerUnit: supply.mlPerUnit,
        volumeMl: take * supply.mlPerUnit,
        supplyDeadline: supply.deadline,
        source: 'topup',
        placement: 'topup',
        note: '未领走余货补配',
      })
    }

    if (remaining > 0) {
      residualUnmet.push({
        requestId: need.requestId,
        requestName: need.name,
        kind: need.kind,
        missing: remaining,
        time: need.time,
        priority: need.priority,
      })
    }
  }

  const allLines = [...lines, ...topupLines]
  const pendingUnits = sumUnits(allLines, line => line.placement === 'pending-unload')
  const topupUnits = sumUnits(topupLines)

  return {
    plan: { boxes, lines: allLines, unmet: residualUnmet, parameters: { ...order.parameters } },
    occupancy,
    usable,
    pendingUnits,
    stoppedUnits: pendingUnits,
    topupUnits,
    unmetUnits: residualUnmet.reduce((total, row) => total + row.missing, 0),
  }
}

/** 新单接替时纳入新清单的行：留在原箱的行与余货补配行；待卸行不进新单。 */
export function selectNewOrderLines(reassignment: Reassignment): PackLine[] {
  return reassignment.plan.lines
    .filter(line => line.placement === 'kept' || line.placement === 'topup')
    .map(line => ({ ...line }))
}

/** 为改派签发的新演算快照构造可在接力交接页展示的 Result。 */
export function reassignmentResult(order: RelayOrder, reassignment: Reassignment): Result {
  const lines = reassignment.plan.lines
  const keptUnits = sumUnits(lines, line => line.placement === 'kept')
  const pendingMl = lines.filter(line => line.placement === 'pending-unload').reduce((total, line) => total + line.volumeMl, 0)

  const findings: Result['findings'] = order.catalog.requests.map(request => {
    const rows = lines.filter(line => line.requestId === request.id)
    const kept = rows.filter(line => line.placement === 'kept')
    const pending = rows.filter(line => line.placement === 'pending-unload')
    const topup = rows.filter(line => line.placement === 'topup')
    const keptUnitsFor = sumUnits(kept)
    const pendingUnitsFor = sumUnits(pending)
    const topupUnitsFor = sumUnits(topup)
    const change = changeForRequest(reassignment.changes, request.id)
    const trace = rows.length
      ? rows.map(line => `${line.supplyId} ×${line.units}（${line.placement === 'kept' ? '留原箱' : line.placement === 'topup' ? '补配' : line.unloadReason === 'overdue' ? '超期待卸' : '取消待卸'}）`).join('、')
      : '箱内无分配行'
    let detail = trace
    if (change?.kind === 'cancel') detail += ' · 提货点已取消，立即停领'
    else if (change?.kind === 'reschedule') detail += ` · 改至第 ${roundMl(change.newTime)} 分钟提货`
    if (pendingUnitsFor) detail += ` · ${pendingUnitsFor} 份待卸且卸前占位`
    if (topupUnitsFor) detail += ` · 余货补配 ${topupUnitsFor} 份`
    const handable = keptUnitsFor + topupUnitsFor
    const tone = pendingUnitsFor || (reassignment.plan.unmet.some(row => row.requestId === request.id)) ? 'warn' : 'good'
    return {
      id: `re-${request.id}`,
      title: request.name,
      detail,
      value: pendingUnitsFor ? `可交接 ${handable}/${request.count} 份 · 停领 ${pendingUnitsFor}` : `${handable}/${request.count} 份`,
      tone,
    }
  })

  const marks = order.catalog.requests.map(request => {
    const rows = lines.filter(line => line.requestId === request.id && line.placement !== 'pending-unload')
    return {
      label: request.name,
      value: sumUnits(rows),
      limit: request.count,
      group: boxCategoryOf(request.kind) === 'cold' ? '保冷' : '常温',
    }
  })

  return {
    headline: reassignment.unmetUnits ? `改派完成 · ${reassignment.unmetUnits} 份仍待协调` : '改派重算完成，新单可接替',
    summary: '仍能交接的货留在原箱；取消或超期的货转待卸，卸箱前仍占位且不另拨；剩余箱位以未领走余货补配，供货期限照旧。',
    metrics: [
      { label: '留在原箱', value: `${keptUnits} 份`, detail: '原箱原批次，交接不变' },
      { label: '转待卸', value: `${reassignment.pendingUnits} 份`, detail: `卸箱前仍占 ${(pendingMl / 1000).toFixed(2)} L，立即停领` },
      { label: '余货补配', value: `${reassignment.topupUnits} 份`, detail: '仅使用重算后剩余箱位' },
      { label: '仍待协调', value: `${reassignment.unmetUnits} 份`, detail: '余货与箱位仍不足的部分' },
    ],
    findings,
    plot: { title: '改派后各提货点可交接份数', unit: '份', variant: 'bars', marks },
  }
}

/** 供页面与测试复用的领取状态推导。 */
export interface PickupStatus {
  requestId: string
  state: 'ready' | 'partial' | 'blocked' | 'collected'
  availableUnits: number
  blockedUnits: number
}

export function pickupStatuses(
  order: RelayOrder,
  reassignment: Reassignment | undefined,
  receipts: PickupReceiptLike[],
): PickupStatus[] {
  const lines = reassignment?.plan.lines ?? order.lines
  return order.catalog.requests.map(request => {
    const rows = lines.filter(line => line.requestId === request.id)
    const availableUnits = sumUnits(rows.filter(line => line.placement === 'kept'))
    const blockedUnits = sumUnits(rows.filter(line => line.placement === 'pending-unload'))
    const collected = receipts.some(receipt => receipt.orderId === order.id && receipt.requestId === request.id)
    let state: PickupStatus['state']
    if (collected) state = 'collected'
    else if (availableUnits > 0 && blockedUnits > 0) state = 'partial'
    else if (availableUnits > 0) state = 'ready'
    else state = 'blocked'
    return { requestId: request.id, state, availableUnits, blockedUnits }
  })
}

interface PickupReceiptLike { orderId: string; requestId: string }

/** 便于在没有完整 workspace 时按当前记录重建原始方案（旧快照兼容）。 */
export function planFromRunOrItems(run: Snapshot, items: Item[]): PackingPlan {
  const ids = run.itemIds ?? []
  const source = ids.length ? items.filter(item => ids.includes(item.id)) : items
  return run.plan ?? buildPackingPlan(source.length ? source : items, run.parameters)
}
