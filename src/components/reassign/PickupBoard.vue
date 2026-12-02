<script setup lang="ts">
import { computed } from 'vue'
import { useWorkspace, workspace } from '../../store'
import { pickupStatuses } from '../../domain/reassign'
import { rowTime } from '../../core/workspace'

const props = defineProps<{ orderId: string }>()
const app = useWorkspace()

const order = computed(() => app.state.orders.find(row => row.id === props.orderId))
const reassignment = computed(() => app.state.reassignments.find(row => row.orderId === props.orderId))
const readonly = computed(() => app.state.role === 'reader' || !!order.value?.supersededBy)

const statuses = computed(() =>
  order.value ? pickupStatuses(order.value, reassignment.value, app.state.pickups) : [],
)

function receiptFor(requestId: string) {
  return app.state.pickups.find(receipt => receipt.orderId === props.orderId && receipt.requestId === requestId)
}

function collect(requestId: string) {
  workspace.registerPickup(props.orderId, requestId)
}

function pillTone(state: string): 'good' | 'warn' | 'neutral' {
  if (state === 'collected' || state === 'ready') return 'good'
  if (state === 'partial' || state === 'blocked') return 'warn'
  return 'neutral'
}

function stateLabel(state: string): string {
  if (state === 'collected') return '已凭旧单领取'
  if (state === 'ready') return '可凭旧单领货'
  if (state === 'partial') return '部分停领'
  return '立即停领'
}
</script>

<template>
  <section class="panel reassign-card" data-testid="pickup-board">
    <h2>提货点领取状态</h2>
    <p class="card-hint">改派期间，未受影响的提货点照常凭旧单领货；取消或超期部分立即停领。</p>
    <ul class="pickup-list">
      <li v-for="status in statuses" :key="status.requestId" class="pickup-row"
        :data-testid="'pickup-' + status.requestId" :data-state="status.state">
        <div class="pickup-info">
          <strong>{{ order?.catalog.requests.find(r => r.id === status.requestId)?.name ?? status.requestId }}</strong>
          <small>
            可领 {{ status.availableUnits }} 份<template v-if="status.blockedUnits"> · 停领 {{ status.blockedUnits }} 份</template>
          </small>
          <small v-if="receiptFor(status.requestId)" class="receipt-time">
            领取登记于 {{ rowTime(receiptFor(status.requestId)!.at) }}，凭证记入本站存储
          </small>
        </div>
        <div class="pickup-action">
          <StatusPill :tone="pillTone(status.state)">{{ stateLabel(status.state) }}</StatusPill>
          <AppButton v-if="status.state === 'ready' || status.state === 'partial'" class="small-button"
            :data-testid="'pickup-' + status.requestId + '-collect'" :disabled="readonly"
            @click="collect(status.requestId)">
            登记凭旧单领货（{{ status.availableUnits }} 份）
          </AppButton>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.card-hint { font-size: 13px; margin-bottom: 12px; }
.pickup-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.pickup-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; border: 1px solid var(--line); background: var(--bg); padding: 10px 12px; flex-wrap: wrap; }
.pickup-info { display: grid; gap: 2px; min-width: 0; }
.pickup-info strong { font-size: 14px; }
.pickup-info small { color: var(--muted); font-size: 12px; }
.receipt-time { color: var(--good); }
.pickup-action { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.small-button { min-height: 31px; padding-inline: 9px !important; font-size: 12px !important; }
</style>
