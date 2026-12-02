import type { Item, Parameters, Result } from '../core/types'

function whole(value: unknown) {
  return Math.max(0, Math.round(Number(value) || 0))
}

function volume(value: number) {
  return `${(value / 1000).toFixed(2)} L`
}

export function evaluate(items: Item[], parameters: Parameters): Result {
  const reserve = whole(Number(parameters.reserve) * 1000)
  const coldLimit = Math.max(0, whole(Number(parameters.cold) * 1000) - reserve)
  const ambientLimit = Math.max(0, whole(Number(parameters.ambient) * 1000) - reserve)
  let cold = coldLimit
  let ambient = ambientLimit
  const records = items.map(item => ({
    item,
    units: whole(item.values.count),
    millilitres: Math.max(0, Math.ceil(Number(item.values.volume) || 0)),
    time: whole(item.values.time),
    priority: whole(item.values.priority),
  }))
  const supply = records.filter(({ item, millilitres }) => item.values.role === '供货' && millilitres > 0)
    .sort((a, b) => a.time - b.time || a.item.id.localeCompare(b.item.id))
  const requests = records.filter(({ item }) => item.values.role === '提货')
    .sort((a, b) => b.priority - a.priority || a.time - b.time || a.item.id.localeCompare(b.item.id))
  let unmet = 0
  let assigned = 0
  const findings: Result['findings'] = []
  const marks: Result['plot']['marks'] = []
  for (const request of requests) {
    const chilled = request.item.values.kind === '鲜奶'
    let remaining = request.units
    const batches: string[] = []
    for (const batch of supply) {
      if (!remaining || !batch.units || batch.time < request.time || batch.item.values.kind !== request.item.values.kind) continue
      const free = chilled ? cold : ambient
      const take = Math.min(remaining, batch.units, Math.floor(free / batch.millilitres))
      if (!take) continue
      remaining -= take
      batch.units -= take
      if (chilled) cold -= take * batch.millilitres
      else ambient -= take * batch.millilitres
      batches.push(`${batch.item.id} ×${take}`)
    }
    const matched = request.units - remaining
    unmet += remaining
    assigned += matched
    const supplyTrace = batches.length ? batches.join('、') : '无可配批次'
    findings.push({
      id: request.item.id, title: request.item.name,
      detail: `${supplyTrace} · 第 ${request.time} 分钟提货${remaining ? ` · 缺 ${remaining} 份` : ''}`,
      value: `${matched}/${request.units} 份`, tone: remaining ? 'warn' : 'good',
    })
    marks.push({ label: request.item.name, value: matched, limit: request.units, group: chilled ? '保冷' : '常温' })
  }
  return {
    headline: !requests.length ? '待录入提货请求' : unmet ? `${unmet} 份待协调` : '提货请求均已配箱',
    summary: '按提货优先度配箱，箱容约束和每批截止时刻均纳入分配。',
    metrics: [
      { label: '已配总量', value: `${assigned} 份`, detail: '全部提货点的匹配份数' },
      { label: '保冷余位', value: volume(cold), detail: `可用容积 ${volume(coldLimit)}，已扣操作留空` },
      { label: '常温余位', value: volume(ambient), detail: `可用容积 ${volume(ambientLimit)}，已扣操作留空` },
    ],
    findings,
    plot: { title: '提货点实配与请求缺口', unit: '份', variant: 'bars', marks },
  }
}
