import { fields, seedRecords } from '../domain/records'
import { controls, scenarios } from '../domain/controls'
import { readState, writeState } from './storage'
import { createSnapshot } from './snapshots'
import { validateFields } from './validation'
import { buildPackingPlan } from '../domain/packing'
import {
  computeReassignment,
  createRelayOrderFromRun,
  makeOrderCode,
  pickupStatuses,
  reassignmentResult,
  selectNewOrderLines,
} from '../domain/reassign'
import type {
  ChangeKind, Handoff, Item, Parameters, PickupChange, PickupReceipt,
  Reassignment, RelayOrder, Role, Snapshot, State,
} from './types'

export function createWorkspace() {
  let current: State = readState() ?? {
    items: structuredClone(seedRecords),
    runs: [],
    handoffs: [],
    role: 'operator',
    orders: [],
    changes: [],
    reassignments: [],
    pickups: [],
  }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run = createSnapshot(items, parameters, scenario)
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    /** 签发接力单：同时把结构化箱位方案固化为可查阅的 RelayOrder。 */
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      const run = current.runs.find(row => row.id === runId)
      if (!run) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const at = new Date().toISOString()
      const sourceItems = run.itemIds?.length
        ? current.items.filter(item => run.itemIds!.includes(item.id))
        : current.items
      const catalogItems = sourceItems.length ? sourceItems : current.items
      const plan = run.plan ?? buildPackingPlan(catalogItems, run.parameters)
      const order = createRelayOrderFromRun(run, plan, catalogItems, at, note.trim())
      const handoff: Handoff = { runId, at, note: note.trim(), orderId: order.id }
      return commit({ ...current, handoffs: [handoff, ...current.handoffs], orders: [order, ...current.orders] })
    },

    /** 在配箱页面登记提货点变更（改时间／取消）；同一提货点重复登记为更新，不产生重复变更。 */
    addChange(input: { orderId: string; requestId: string; kind: ChangeKind; newTime?: number; reason?: string }) {
      if (current.role === 'reader') return '访客仅可查看，不能登记变更。'
      const order = current.orders.find(row => row.id === input.orderId)
      if (!order) return '请先签发接力单，再登记提货点变更。'
      if (order.supersededBy) return '旧单已被新单接替，仅供查阅，不能再登记变更。'
      const request = order.catalog.requests.find(row => row.id === input.requestId)
      if (!request) return '请选择有效的提货点。'
      const kind: ChangeKind = input.kind === 'cancel' ? 'cancel' : 'reschedule'
      let newTime: number | undefined
      if (kind === 'reschedule') {
        const value = Number(input.newTime)
        if (!Number.isFinite(value) || value < 0 || value > 1440) return '请填写有效的改后提货时刻（0–1440 分钟）。'
        newTime = Math.round(value)
      }
      const now = new Date().toISOString()
      const reason = (input.reason ?? '').trim()
      const existing = current.changes.find(change => change.orderId === order.id && change.requestId === request.id)
      if (existing) {
        const updated: PickupChange = {
          ...existing, kind, newTime, reason, revision: existing.revision + 1,
        }
        return commit({ ...current, changes: current.changes.map(change => change.id === existing.id ? updated : change) })
      }
      const change: PickupChange = {
        id: crypto.randomUUID(),
        orderId: order.id,
        requestId: request.id,
        requestName: request.name,
        kind,
        newTime,
        reason,
        createdAt: now,
        revision: 1,
      }
      return commit({ ...current, changes: [change, ...current.changes] })
    },

    /**
     * 重算改派：每个旧单至多一条 Reassignment，重复点击／中断重试走同一记录，
     * 纯函数重算得到相同行 id 与占位，不会重复占位或重复生成改派记录。
     */
    applyReassignment(orderId: string) {
      if (current.role === 'reader') return '访客仅可查看，不能运行改派重算。'
      const order = current.orders.find(row => row.id === orderId)
      if (!order) return '请先签发接力单。'
      if (order.supersededBy) return '旧单已被新单接替，仅供查阅，不能再重算。'
      const changes = current.changes.filter(change => change.orderId === orderId)
      const output = computeReassignment(order, changes)
      const now = new Date().toISOString()
      const existing = current.reassignments.find(row => row.orderId === orderId)
      const record: Reassignment = {
        id: existing?.id ?? crypto.randomUUID(),
        orderId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        revision: (existing?.revision ?? 0) + 1,
        changes: changes.map(change => ({ ...change })),
        plan: output.plan,
        occupancy: output.occupancy,
        usable: output.usable,
        pendingUnits: output.pendingUnits,
        stoppedUnits: output.stoppedUnits,
        topupUnits: output.topupUnits,
        unmetUnits: output.unmetUnits,
        handling: existing ? { ...existing.handling } : {},
        stage: existing?.stage === 'issued' ? 'issued' : 'recalculated',
        newOrderId: existing?.newOrderId,
        issuedAt: existing?.issuedAt,
      }
      const reassignments = existing
        ? current.reassignments.map(row => row.id === existing.id ? record : row)
        : [record, ...current.reassignments]
      return commit({ ...current, reassignments })
    },

    /** 登记单行装卸进度（待卸行卸箱、补配行装车），进度随存储持久化，刷新可恢复。 */
    setLineHandling(reassignId: string, lineId: string, key: 'loaded' | 'unloaded', value: boolean) {
      if (current.role === 'reader') return '访客仅可查看装卸进度。'
      const reassignment = current.reassignments.find(row => row.id === reassignId)
      if (!reassignment) return '请先运行改派重算，再登记装卸。'
      const order = current.orders.find(row => row.id === reassignment.orderId)
      if (order?.supersededBy) return '旧单已被新单接替，装卸记录仅供查阅。'
      const line = reassignment.plan.lines.find(row => row.id === lineId)
      if (!line) return '该箱位行已随重算更新，请重新核对。'
      const entry = { ...(reassignment.handling[lineId] ?? {}) }
      if (key === 'loaded') {
        entry.loaded = value
        entry.loadedAt = value ? new Date().toISOString() : undefined
      } else {
        entry.unloaded = value
        entry.unloadedAt = value ? new Date().toISOString() : undefined
      }
      const handling = { ...reassignment.handling, [lineId]: entry }
      const updated: Reassignment = { ...reassignment, handling, updatedAt: new Date().toISOString() }
      return commit({
        ...current,
        reassignments: current.reassignments.map(row => row.id === reassignId ? updated : row),
      })
    },

    /** 整箱卸箱登记：把箱内全部待卸行标记为已卸。 */
    setBoxUnloaded(reassignId: string, boxId: string, value: boolean) {
      if (current.role === 'reader') return '访客仅可查看装卸进度。'
      const reassignment = current.reassignments.find(row => row.id === reassignId)
      if (!reassignment) return '请先运行改派重算，再登记卸箱。'
      const order = current.orders.find(row => row.id === reassignment.orderId)
      if (order?.supersededBy) return '旧单已被新单接替，装卸记录仅供查阅。'
      const now = new Date().toISOString()
      const handling = { ...reassignment.handling }
      for (const line of reassignment.plan.lines) {
        if (line.boxId !== boxId || line.placement !== 'pending-unload') continue
        const entry = { ...(handling[line.id] ?? {}) }
        entry.unloaded = value
        entry.unloadedAt = value ? now : undefined
        handling[line.id] = entry
      }
      const updated: Reassignment = { ...reassignment, handling, updatedAt: now }
      return commit({
        ...current,
        reassignments: current.reassignments.map(row => row.id === reassignId ? updated : row),
      })
    },

    /** 改派期间，未受影响（或仍有可交接行）的提货点凭旧单登记领取；取消／超期部分不可领。 */
    registerPickup(orderId: string, requestId: string) {
      if (current.role === 'reader') return '访客仅可查看领取状态。'
      const order = current.orders.find(row => row.id === orderId)
      if (!order) return '接力单不存在。'
      if (order.supersededBy) return '旧单已被新单接替，领取记录仅供查阅。'
      if (current.pickups.some(receipt => receipt.orderId === orderId && receipt.requestId === requestId)) return ''
      const reassignment = current.reassignments.find(row => row.orderId === orderId)
      const status = pickupStatuses(order, reassignment, current.pickups).find(row => row.requestId === requestId)
      if (!status || status.availableUnits <= 0) return '取消或超期的部分已立即停领，不能登记领取。'
      const request = order.catalog.requests.find(row => row.id === requestId)
      const receipt: PickupReceipt = {
        id: crypto.randomUUID(),
        orderId,
        requestId,
        requestName: request?.name ?? requestId,
        units: status.availableUnits,
        at: new Date().toISOString(),
      }
      return commit({ ...current, pickups: [receipt, ...current.pickups] })
    },

    /**
     * 签发接替新单：原子地写入新演算、签发凭证与新接力单，并把旧单标记为已接替。
     * 已签发过的改派重试时直接返回，不重复出单。
     */
    issueReassignment(reassignId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发新单。'
      const reassignment = current.reassignments.find(row => row.id === reassignId)
      if (!reassignment) return '请先运行重算改派。'
      // 中断后重试：本改派已出过新单时直接成功返回，绝不二次出单。
      if (reassignment.stage === 'issued' && reassignment.newOrderId) return ''
      const order = current.orders.find(row => row.id === reassignment.orderId)
      if (!order) return '原接力单不存在。'
      if (order.supersededBy) return '旧单已被新单接替，不能重复出单。'

      const at = new Date().toISOString()
      const noteText = note.trim() || '改派接替：按重算结果签发新接力单，旧单留存供查阅。'
      const newLines = selectNewOrderLines(reassignment)
      const newOrder: RelayOrder = {
        id: crypto.randomUUID(),
        code: makeOrderCode(at),
        at,
        scenario: `改派接替 · ${order.scenario}`,
        parameters: { ...order.parameters },
        boxes: reassignment.plan.boxes.map(box => ({ ...box })),
        lines: newLines,
        catalog: order.catalog,
        unmet: reassignment.plan.unmet.map(row => ({ ...row })),
        note: noteText,
        kind: 'replacement',
        supersedesOrderId: order.id,
        sourceReassignId: reassignment.id,
      }
      const result = reassignmentResult(order, reassignment)
      const run: Snapshot = {
        id: crypto.randomUUID(),
        at,
        scenario: newOrder.scenario,
        parameters: { ...order.parameters },
        inputs: [
          ...order.catalog.requests.map(request => `${request.name} · ${request.id}`),
          ...order.catalog.supplies.map(supply => `${supply.name} · ${supply.id}`),
        ],
        itemIds: [
          ...order.catalog.supplies.map(supply => supply.id),
          ...order.catalog.requests.map(request => request.id),
        ],
        result,
        plan: {
          boxes: newOrder.boxes.map(box => ({ ...box })),
          lines: newOrder.lines.map(line => ({ ...line })),
          unmet: newOrder.unmet.map(row => ({ ...row })),
          parameters: { ...newOrder.parameters },
        },
      }
      const handoff: Handoff = { runId: run.id, at, note: noteText, orderId: newOrder.id }
      const updatedReassignment: Reassignment = {
        ...reassignment,
        stage: 'issued',
        newOrderId: newOrder.id,
        issuedAt: at,
        updatedAt: at,
      }
      const updatedOrder: RelayOrder = { ...order, supersededBy: newOrder.id, supersededAt: at }

      return commit({
        ...current,
        orders: [newOrder, ...current.orders.map(row => row.id === order.id ? updatedOrder : row)],
        runs: [run, ...current.runs],
        handoffs: [handoff, ...current.handoffs],
        reassignments: current.reassignments.map(row => row.id === reassignment.id ? updatedReassignment : row),
      })
    },

    /** 一键载入叙事演练基线：按「临时单冷箱」方案生成已签发接力单（与首次样例记录配套）。 */
    loadDemoBaseline() {
      if (current.orders.length) return '已有接力单，请直接选择该单登记变更与装卸。'
      const items = current.items.length ? current.items : structuredClone(seedRecords)
      const scenarioDefinition = scenarios[1] ?? scenarios[0]
      const parameters = { ...scenarioDefinition.values }
      const scenario = `${scenarioDefinition.name} · 演练基线`
      const run = createSnapshot(items, parameters, scenario)
      const at = new Date().toISOString()
      const note = `演练基线：按「${scenarioDefinition.name}」方案签发的接力单，箱里已有货。`
      const order = createRelayOrderFromRun(run, run.plan as NonNullable<Snapshot['plan']>, items, at, note)
      const handoff: Handoff = { runId: run.id, at, note, orderId: order.id }
      return commit({
        ...current,
        runs: [run, ...current.runs],
        handoffs: [handoff, ...current.handoffs],
        orders: [order, ...current.orders],
      })
    },
  }
}

export const workspace = createWorkspace()
