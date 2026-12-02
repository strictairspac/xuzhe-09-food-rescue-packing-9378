<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWorkspace, workspace } from '../../store'
import { rowTime } from '../../core/workspace'
import type { ChangeKind } from '../../core/types'

const props = defineProps<{ orderId: string }>()
const app = useWorkspace()

const order = computed(() => app.state.orders.find(row => row.id === props.orderId))
const requests = computed(() => order.value?.catalog.requests ?? [])
const reassign = computed(() => app.state.reassignments.find(row => row.orderId === props.orderId))
const changes = computed(() =>
  app.state.changes
    .filter(change => change.orderId === props.orderId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.revision - a.revision),
)

const requestId = ref(requests.value[0]?.id ?? '')
const kind = ref<ChangeKind>('reschedule')
const newTime = ref<number | string>(requests.value[0]?.time ?? '')
const reason = ref('')
const error = ref('')
const saved = ref('')
const readonly = computed(() => app.state.role === 'reader' || !!order.value?.supersededBy)

function chooseRequest(id: string) {
  requestId.value = id
  const target = requests.value.find(row => row.id === id)
  newTime.value = target?.time ?? ''
}

function submit() {
  error.value = ''
  saved.value = ''
  if (!requestId.value && requests.value.length) requestId.value = requests.value[0].id
  const result = workspace.addChange({
    orderId: props.orderId,
    requestId: requestId.value,
    kind: kind.value,
    newTime: kind.value === 'reschedule' ? Number(newTime.value) : undefined,
    reason: reason.value,
  })
  if (result) {
    error.value = result
  } else {
    saved.value = '变更已登记。点击右侧「重算改派」后，箱位与装卸状态才会按新变更重算。'
    reason.value = ''
  }
}

function changeLabel(kindValue: ChangeKind, time?: number) {
  return kindValue === 'cancel' ? '取消提货' : `改至第 ${time ?? '?'} 分钟`
}

function applied(changeId: string) {
  return !!reassign.value?.changes.some(change => change.id === changeId)
}
</script>

<template>
  <section class="panel reassign-card" data-testid="change-desk">
    <h2>提货点变更登记</h2>
    <p class="card-hint">提货点临时改时间或取消时，先在这里登记，再到箱位板重算。</p>
    <form class="change-form" novalidate @submit.prevent="submit">
      <label class="field"><span>提货点</span>
        <select data-testid="change-request" :value="requestId" :disabled="readonly" @change="chooseRequest(($event.target as HTMLSelectElement).value)">
          <option v-for="request in requests" :key="request.id" :value="request.id">
            {{ request.name }}（{{ request.id }} · 第 {{ request.time }} 分钟）
          </option>
        </select>
      </label>
      <label class="field"><span>变更类型</span>
        <select data-testid="change-kind" v-model="kind" :disabled="readonly">
          <option value="reschedule">临时改时间</option>
          <option value="cancel">取消（整点停领）</option>
        </select>
      </label>
      <label v-if="kind === 'reschedule'" class="field"><span>改后提货时刻 <small>分钟，距 17:00</small></span>
        <input data-testid="change-new-time" v-model="newTime" type="number" min="0" max="1440" step="1" :disabled="readonly" />
      </label>
      <label class="field"><span>变更原因（可选）</span>
        <input data-testid="change-reason" v-model="reason" type="text" maxlength="120" placeholder="如：路上堵车、社区临时会议" :disabled="readonly" />
      </label>
      <div class="actions">
        <AppButton primary type="submit" data-testid="add-change" :disabled="readonly || !requests.length">登记变更</AppButton>
      </div>
      <p v-if="error" class="feedback" role="alert" data-testid="change-error">{{ error }}</p>
      <p v-if="saved" class="saved-note" data-testid="change-saved">{{ saved }}</p>
    </form>

    <div v-if="changes.length" class="change-list" aria-label="已登记变更">
      <h3>已登记变更（{{ changes.length }}）</h3>
      <article v-for="change in changes" :key="change.id" class="change-item" :data-testid="'change-item-' + change.id">
        <div class="change-item-head">
          <strong>{{ change.requestName }}</strong>
          <StatusPill :tone="change.kind === 'cancel' ? 'warn' : 'neutral'">{{ changeLabel(change.kind, change.newTime) }}</StatusPill>
        </div>
        <p class="change-meta">
          <span>{{ rowTime(change.createdAt) }}</span>
          <StatusPill :tone="applied(change.id) ? 'good' : 'warn'">{{ applied(change.id) ? '已纳入重算' : '待重算' }}</StatusPill>
        </p>
        <p v-if="change.reason" class="change-reason">原因：{{ change.reason }}</p>
      </article>
    </div>
  </section>
</template>

<style scoped>
.card-hint { font-size: 13px; margin-bottom: 14px; }
.change-form { display: grid; gap: 11px; }
.change-list { margin-top: 18px; display: grid; gap: 9px; }
.change-list h3 { font-size: 14px; color: var(--fg); }
.change-item { border: 1px solid var(--line); background: var(--bg); padding: 10px 12px; display: grid; gap: 5px; }
.change-item-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.change-item-head strong { font-size: 14px; }
.change-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0; font-size: 12px; color: var(--muted); }
.change-reason { margin: 0; font-size: 12.5px; color: var(--muted); }
.saved-note { margin: 0; font-size: 13px; color: var(--good); }
</style>
