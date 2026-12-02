import type { Field, Item } from '../core/types'

export const fields: Field[] = [
  { key: 'role', label: '交接方向', type: 'select', options: ['供货', '提货'] },
  { key: 'kind', label: '密封品类', type: 'select', options: ['面包', '鲜奶', '谷物'] },
  { key: 'count', label: '份数', type: 'number', unit: '份', min: 1, max: 500 },
  { key: 'volume', label: '供货单份体积', type: 'number', unit: 'mL', min: 0, max: 20000 },
  { key: 'time', label: '交接截止／提货时刻', type: 'number', unit: '分钟', min: 0, max: 1440 },
  { key: 'priority', label: '提货紧急度', type: 'number', min: 0, max: 5 },
]

export const seedRecords: Item[] = [
  { id: 'B-21', name: '屋檐面包房·晚炉', group: '常温供货', values: { role: '供货', kind: '面包', count: 10, volume: 240, time: 120, priority: 0 }, note: '每份已独立封袋，17:00 后开始计时。' },
  { id: 'M-17', name: '街角便利·鲜奶', group: '保冷供货', values: { role: '供货', kind: '鲜奶', count: 7, volume: 400, time: 75, priority: 0 }, note: '店员已确认此批的交接期限。' },
  { id: 'M-18', name: '街角便利·鲜奶加送', group: '保冷供货', values: { role: '供货', kind: '鲜奶', count: 5, volume: 500, time: 110, priority: 0 }, note: '与 M-17 分开放置。' },
  { id: 'G-09', name: '松径粮铺·谷物杯', group: '常温供货', values: { role: '供货', kind: '谷物', count: 6, volume: 300, time: 180, priority: 0 }, note: '未开封干谷物。' },
  { id: 'P-01', name: '西门暖餐点·鲜奶', group: '提货点', values: { role: '提货', kind: '鲜奶', count: 3, volume: 0, time: 45, priority: 5 }, note: '西门志愿者最先到。' },
  { id: 'P-02', name: '东巷课后站·鲜奶', group: '提货点', values: { role: '提货', kind: '鲜奶', count: 5, volume: 0, time: 85, priority: 3 }, note: '提货人复点盒数后签字。' },
  { id: 'P-03', name: '北院互助点·面包', group: '提货点', values: { role: '提货', kind: '面包', count: 8, volume: 0, time: 65, priority: 4 }, note: '面包独立装入常温箱。' },
  { id: 'P-04', name: '长桌邻里屋·谷物', group: '提货点', values: { role: '提货', kind: '谷物', count: 5, volume: 0, time: 95, priority: 2 }, note: '收货人自行按份发放。' },
]
