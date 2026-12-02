import type { State } from './types'
import { meta } from './workspace'

const key = meta.slug + ':workspace:v1'

export function readState(): State | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.runs) || !Array.isArray(data.handoffs)) return
    if (!['operator', 'reviewer', 'reader'].includes(data.role)) return
    // 兼容改派功能上线前的浏览器存档：补齐新增集合，旧快照缺 plan 时由签发逻辑重建。
    return {
      items: data.items,
      runs: data.runs,
      handoffs: data.handoffs,
      role: data.role,
      orders: Array.isArray(data.orders) ? data.orders : [],
      changes: Array.isArray(data.changes) ? data.changes : [],
      reassignments: Array.isArray(data.reassignments) ? data.reassignments : [],
      pickups: Array.isArray(data.pickups) ? data.pickups : [],
    }
  } catch {
    return undefined
  }
}

export function writeState(state: State) {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存本次更改，请释放存储空间后重试，或先导出交接凭证。'
  }
}

export const workspaceStorageKey = key
