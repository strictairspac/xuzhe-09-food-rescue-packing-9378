<script setup lang="ts">
import { computed } from 'vue'
import { useWorkspace, workspace } from '../../store'
import { formatLitres } from '../../domain/packing'
import type { PackLine } from '../../core/types'

const props = defineProps<{ orderId: string }>()
const app = useWorkspace()

const order = computed(() => app.state.orders.find(row => row.id === props.orderId))
const reassignment = computed(() => app.state.reassignments.find(row => row.orderId === props.orderId))
const readonly = computed(() => app.state.role === 'reader' || !!order.value?.supersededBy)

interface BoardBox {
  id: string
  code: string
  label: string
  category: string
  usableMl: number
  capacityMl: number
  lines: PackLine[]
  plannedMl: number
  physicalMl: number
  pendingLines: PackLine[]
  pendingDone: number
  meterPct: number
}

const boxes = computed<BoardBox[]>(() => {
  const currentOrder = order.value
  if (!currentOrder) return []
  const planLines = reassignment.value?.plan.lines ?? currentOrder.lines
  const handling = reassignment.value?.handling ?? {}
  return currentOrder.boxes.map(box => {
    const lines = planLines.filter(line => line.boxId === box.id)
    const plannedMl = reassignment.value?.occupancy[box.id]
      ?? lines.reduce((total, line) => total + line.volumeMl, 0)
    const physicalMl = lines.reduce((total, line) =>
      handling[line.id]?.unloaded ? total : total + line.volumeMl, 0)
    const pendingLines = lines.filter(line => line.placement === 'pending-unload')
    const pendingDone = pendingLines.filter(line => handling[line.id]?.unloaded).length
    return {
      id: box.id,
      code: box.code,
      label: box.label,
      category: box.category === 'cold' ? '保冷' : '常温',
      usableMl: reassignment.value?.usable[box.id] ?? box.usableMl,
      capacityMl: box.capacityMl,
      lines,
      plannedMl,
      physicalMl,
      pendingLines,
      pendingDone,
      meterPct: Math.min(100, Math.round((plannedMl / Math.max(1, box.usableMl)) * 100)),
    }
  })
})

const progress = computed(() => {
  if (!reassignment.value) return { done: 0, total: 0 }
  const handling = reassignment.value.handling
  let done = 0
  let total = 0
  for (const line of reassignment.value.plan.lines) {
    if (line.placement === 'pending-unload') {
      total += 1
      if (handling[line.id]?.unloaded) done += 1
    } else if (line.placement === 'topup') {
      total += 1
      if (handling[line.id]?.loaded) done += 1
    }
  }
  return { done, total }
})

function isDone(line: PackLine): boolean {
  const entry = reassignment.value?.handling[line.id]
  return line.placement === 'pending-unload' ? !!entry?.unloaded : !!entry?.loaded
}

function toggleLine(line: PackLine) {
  const re = reassignment.value
  if (!re || readonly.value) return
  const done = isDone(line)
  workspace.setLineHandling(re.id, line.id, line.placement === 'pending-unload' ? 'unloaded' : 'loaded', !done)
}

function toggleBoxUnload(box: BoardBox) {
  const re = reassignment.value
  if (!re || readonly.value || !box.pendingLines.length) return
  const allDone = box.pendingDone === box.pendingLines.length
  workspace.setBoxUnloaded(re.id, box.id, !allDone)
}

function placementText(line: PackLine): string {
  if (line.placement === 'topup') return '余货补配'
  if (line.placement === 'pending-unload') return line.unloadReason === 'overdue' ? '待卸 · 超期' : '待卸 · 取消'
  return '留在原箱'
}

function placementTone(line: PackLine): 'good' | 'warn' | 'neutral' {
  if (line.placement === 'pending-unload') return 'warn'
  if (line.placement === 'topup') return 'good'
  return 'good'
}
</script>

<template>
  <section class="panel box-board" data-testid="box-board">
    <div class="board-head">
      <div>
        <h2>配箱与装卸登记</h2>
        <p class="card-hint">重算后行仍按原箱展示；待卸货卸箱登记前始终计入占位，补配只吃剩余箱位。</p>
      </div>
      <StatusPill v-if="reassignment" :tone="progress.total && progress.done === progress.total ? 'good' : 'neutral'"
        data-testid="handling-progress">
        装卸进度 {{ progress.done }}/{{ progress.total }} 已登记 · 自动保存可恢复
      </StatusPill>
      <StatusPill v-else tone="neutral">原始单已装箱</StatusPill>
    </div>

    <p v-if="reassignment && !progress.total" class="card-hint" data-testid="handling-progress-empty">
      本次重算没有待卸或补配行；原始货物均在原箱待交接。
    </p>

    <div v-for="box in boxes" :key="box.id" class="box-card" :data-testid="'box-' + box.id">
      <header class="box-head">
        <div class="box-title">
          <span class="box-code">{{ box.code }}</span>
          <strong>{{ box.label }}（{{ box.category }}）</strong>
          <small>总容积 {{ formatLitres(box.capacityMl) }} · 可用 {{ formatLitres(box.usableMl) }}</small>
        </div>
        <div class="box-meter" :aria-label="`${box.label}重算占位 ${formatLitres(box.plannedMl)}`">
          <span class="meter-track"><span class="meter-fill" :style="{ width: box.meterPct + '%' }" /></span>
          <output :data-testid="'box-occupancy-' + box.id">
            重算占位 {{ formatLitres(box.plannedMl) }}（{{ box.meterPct }}%）
            <em v-if="box.plannedMl !== box.physicalMl"> · 卸后在箱 {{ formatLitres(box.physicalMl) }}</em>
          </output>
        </div>
        <AppButton v-if="box.pendingLines.length" class="small-button" secondary
          :data-testid="'unload-box-' + box.id" :disabled="readonly"
          @click="toggleBoxUnload(box)">
          {{ box.pendingDone === box.pendingLines.length ? '撤销整箱卸登记' : '整箱登记卸待卸项（' + box.pendingLines.length + '）' }}
        </AppButton>
      </header>

      <div class="table-scroll">
        <table aria-label="箱位分配与装卸状态">
          <thead>
            <tr>
              <th scope="col">供货批号 → 提货点</th>
              <th scope="col">品类</th>
              <th scope="col">份数</th>
              <th scope="col">单份体积</th>
              <th scope="col">提货时刻</th>
              <th scope="col">箱内状态</th>
              <th scope="col">装卸登记</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="line in box.lines" :key="line.id" :data-testid="'line-' + line.id"
              :class="{ 'line-pending': line.placement === 'pending-unload', 'line-topup': line.placement === 'topup' }">
              <th scope="row">
                <span class="line-batch">{{ line.supplyId }}</span>
                <span class="line-arrow">→</span>
                {{ line.requestName }}
                <small class="line-sub">{{ line.supplyName }}</small>
              </th>
              <td>{{ line.kind }}</td>
              <td class="num">{{ line.units }}</td>
              <td class="num">{{ line.mlPerUnit }} mL<br /><small>占 {{ formatLitres(line.volumeMl) }}</small></td>
              <td class="num">第 {{ line.requestTime }} 分钟<small v-if="line.supplyDeadline !== line.requestTime"> · 期限 {{ line.supplyDeadline }}</small></td>
              <td><StatusPill :tone="placementTone(line)">{{ placementText(line) }}</StatusPill></td>
              <td>
                <AppButton v-if="line.placement === 'pending-unload'" class="small-button"
                  :primary="isDone(line)" :data-testid="'unload-line-' + line.id" :disabled="readonly || !reassignment"
                  @click="toggleLine(line)">
                  {{ isDone(line) ? '✓ 已卸（撤销）' : '登记卸箱' }}
                </AppButton>
                <AppButton v-else-if="line.placement === 'topup'" class="small-button"
                  :primary="isDone(line)" :data-testid="'load-line-' + line.id" :disabled="readonly || !reassignment"
                  @click="toggleLine(line)">
                  {{ isDone(line) ? '✓ 已装车（撤销）' : '登记装车' }}
                </AppButton>
                <span v-else class="line-loaded-static">✓ 签单时已装</span>
              </td>
            </tr>
            <tr v-if="!box.lines.length"><td colspan="7" class="empty">本箱暂无分配行。</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>

<style scoped>
.box-board { display: grid; gap: 16px; }
.board-head { display: flex; align-items: start; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
.board-head h2 { margin-bottom: 4px; }
.card-hint { font-size: 13px; margin: 0; }
.box-card { border: 1px solid var(--line); background: var(--bg); padding: 14px; display: grid; gap: 12px; }
.box-head { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
.box-title { display: grid; gap: 2px; min-width: 220px; }
.box-title strong { font-size: 15px; }
.box-title small { color: var(--muted); font-size: 12px; }
.box-code { display: inline-grid; place-items: center; width: fit-content; background: var(--accent); color: var(--inverse); font: 600 11px var(--code); padding: 2px 7px; letter-spacing: .06em; }
.box-meter { flex: 1; min-width: 220px; display: grid; gap: 4px; }
.meter-track { height: 10px; background: color-mix(in oklch, var(--line), var(--panel) 45%); overflow: hidden; display: block; }
.meter-fill { display: block; height: 100%; background: var(--accent); transition: width .25s ease; }
.box-meter output { font: 600 12px var(--code); color: var(--muted); }
.box-meter output em { font-style: normal; color: var(--warn); }
.small-button { min-height: 31px; padding-inline: 9px !important; font-size: 12px !important; }
.line-batch { font-family: var(--code); font-size: 12px; background: var(--panel-strong); padding: 1px 5px; margin-right: 4px; }
.line-arrow { color: var(--accent); margin: 0 4px; }
.line-sub { display: block; color: var(--muted); font-weight: 400; font-size: 11.5px; }
.num { font-variant-numeric: tabular-nums; white-space: nowrap; }
:deep(.line-pending) { background: color-mix(in oklch, var(--warn), var(--panel) 88%); }
:deep(.line-topup) { background: color-mix(in oklch, var(--good), var(--panel) 90%); }
.line-loaded-static { font-size: 12px; color: var(--good); white-space: nowrap; }
</style>
