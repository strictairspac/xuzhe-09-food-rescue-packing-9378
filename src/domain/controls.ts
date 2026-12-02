import type { Field, Scenario } from '../core/types'

export const controls: Field[] = [
  { key: 'cold', label: '保冷箱可用容积', type: 'number', unit: 'L', min: 0, max: 300, step: 0.1 },
  { key: 'ambient', label: '常温箱可用容积', type: 'number', unit: 'L', min: 0, max: 300, step: 0.1 },
  { key: 'reserve', label: '每箱操作留空', type: 'number', unit: 'L', min: 0, max: 300, step: 0.1 },
]

export const scenarios: Scenario[] = [
  { name: '双箱满勤', description: '两组志愿者均携带约定容积的箱子。', values: { cold: 5, ambient: 6, reserve: 0.4 } },
  { name: '临时单冷箱', description: '西门只带一只 2.1 L 的保冷箱，扣除留空后复核奶类缺口。', values: { cold: 2.1, ambient: 6, reserve: 0.4 } },
  { name: '常温车辆换班', description: '常温箱更换为小箱，盘点面包和谷物的分配差额。', values: { cold: 5, ambient: 3.4, reserve: 0.4 } },
]
