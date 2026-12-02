export type InputValue = string | number
export type Field = { key: string; label: string; type: 'number' | 'text' | 'select'; unit?: string; min?: number; max?: number; step?: number; options?: string[] }
export type Item = { id: string; name: string; group: string; values: Record<string, InputValue>; note: string }
export type Scenario = { name: string; description: string; values: Record<string, InputValue> }
export type Tone = 'good' | 'warn' | 'neutral'
export type Finding = { id: string; title: string; detail: string; value: string; tone: Tone }
export type Metric = { label: string; value: string; detail: string }
export type Mark = { label: string; value: number; limit?: number; group?: string }
export type Plot = { title: string; unit: string; marks: Mark[]; variant: 'bars' | 'line' | 'range' | 'matrix' | 'stack' }
export type Result = { headline: string; summary: string; metrics: Metric[]; findings: Finding[]; plot: Plot }
export type Parameters = Record<string, InputValue>

export type Role = 'operator' | 'reviewer' | 'reader'
export type Snapshot = { id: string; at: string; scenario: string; parameters: Parameters; inputs: string[]; itemIds?: string[]; result: Result; plan?: PackingPlan }
export type Handoff = { runId: string; at: string; note: string; orderId?: string }
export type State = {
  items: Item[]
  runs: Snapshot[]
  handoffs: Handoff[]
  role: Role
  orders: RelayOrder[]
  changes: PickupChange[]
  reassignments: Reassignment[]
  pickups: PickupReceipt[]
}

// ---------------------------------------------------------------------------
// 接力单、箱位分配与改派（提货点改时／取消后的装卸重算）
// ---------------------------------------------------------------------------

export type BoxCategory = 'cold' | 'ambient'

export interface BoxSpec {
  id: string
  code: string
  label: string
  category: BoxCategory
  /** 箱体总容积（整数 mL，由 L 参数换算并取整） */
  capacityMl: number
  /** 每箱操作留空（mL） */
  headroomMl: number
  /** 可用于装货的容积（mL） */
  usableMl: number
}

/**
 * 一条箱位分配（某供货批次的若干份装入某箱、交给某提货点）。
 * placement 表示重算后的去向：
 * - kept：仍能交接，留在原箱；
 * - pending-unload：取消或超期，转待卸，卸箱登记前仍占原箱位；
 * - topup：用未领走的余货补配的新行。
 */
export type LinePlacement = 'kept' | 'pending-unload' | 'topup'
export type UnloadReason = 'cancel' | 'overdue'

export interface PackLine {
  id: string
  boxId: string
  category: BoxCategory
  requestId: string
  requestName: string
  /** 该行当前适用的提货时刻（分钟）；改时仍可交接时更新为新时刻 */
  requestTime: number
  priority: number
  supplyId: string
  supplyName: string
  kind: string
  units: number
  /** 每份所需毫升（向上取整） */
  mlPerUnit: number
  /** 本行占用容积 = units * mlPerUnit */
  volumeMl: number
  /** 供货批次的交接截止时刻（分钟），即供货期限 */
  supplyDeadline: number
  source: 'original' | 'topup'
  placement: LinePlacement
  changeId?: string
  unloadReason?: UnloadReason
  note?: string
}

export interface SupplyInfo {
  id: string
  name: string
  kind: string
  count: number
  mlPerUnit: number
  deadline: number
}

export interface RequestInfo {
  id: string
  name: string
  kind: string
  count: number
  time: number
  priority: number
}

export type OrderCatalog = { supplies: SupplyInfo[]; requests: RequestInfo[] }

export interface UnmetDemand {
  requestId: string
  requestName: string
  kind: string
  missing: number
  time: number
  priority: number
}

export interface PackingPlan {
  boxes: BoxSpec[]
  lines: PackLine[]
  unmet: UnmetDemand[]
  parameters: Parameters
}

/** 签发的接力单（旧单）或改派后接替的新单，自带供货／需求快照，供查阅与导出。 */
export interface RelayOrder {
  id: string
  /** 展示单号 */
  code: string
  runId?: string
  at: string
  scenario: string
  parameters: Parameters
  boxes: BoxSpec[]
  /** 本单有效装箱清单（旧单为签发时的原始分配；新单为保留行＋补配行） */
  lines: PackLine[]
  catalog: OrderCatalog
  unmet: UnmetDemand[]
  note: string
  kind: 'original' | 'replacement'
  /** 新单：接替的旧单 id */
  supersedesOrderId?: string
  sourceReassignId?: string
  /** 旧单：被哪张新单接替 */
  supersededBy?: string
  supersededAt?: string
}

export type ChangeKind = 'reschedule' | 'cancel'

/** 提货点临时变更登记（改时间或取消）。同一提货点只保留一条有效变更，重复登记为更新。 */
export interface PickupChange {
  id: string
  orderId: string
  requestId: string
  requestName: string
  kind: ChangeKind
  /** 改时间后的提货时刻（分钟）；cancel 时为空 */
  newTime?: number
  reason: string
  createdAt: string
  revision: number
}

/** 单行的装卸登记进度（持久化，中断后可恢复）。 */
export interface LineHandling {
  loaded?: boolean
  unloaded?: boolean
  loadedAt?: string
  unloadedAt?: string
}

export type ReassignStage = 'recalculated' | 'issued'

/** 一次改派的重算结果与装卸进度；每个旧单至多一条，重试走同一记录（幂等）。 */
export interface Reassignment {
  id: string
  orderId: string
  createdAt: string
  updatedAt: string
  revision: number
  /** 本次重算所依据的变更快照 */
  changes: PickupChange[]
  /** 重算后的箱内状态（含留在原箱、待卸、补配行） */
  plan: PackingPlan
  /** 重算时各箱已占位容积（mL），待卸行计入；补配后口径 */
  occupancy: Record<string, number>
  /** 重算时各箱可装容积快照 */
  usable: Record<string, number>
  pendingUnits: number
  stoppedUnits: number
  topupUnits: number
  unmetUnits: number
  /** lineId -> 装卸进度 */
  handling: Record<string, LineHandling>
  stage: ReassignStage
  newOrderId?: string
  issuedAt?: string
}

/** 凭旧单在改派期间完成的提货领取登记（同一单＋提货点只一条，重试不重复）。 */
export interface PickupReceipt {
  id: string
  orderId: string
  requestId: string
  requestName: string
  units: number
  at: string
}
