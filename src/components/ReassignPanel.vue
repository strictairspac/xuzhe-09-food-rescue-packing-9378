<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useWorkspace, workspace } from '../store'
import { rowTime } from '../core/workspace'
import ChangeDesk from './reassign/ChangeDesk.vue'
import BoxBoard from './reassign/BoxBoard.vue'
import PickupBoard from './reassign/PickupBoard.vue'

const app = useWorkspace()
const route = useRoute()

const queryOrder = typeof route.query.order === 'string' ? route.query.order : ''
const selectedRef = ref(queryOrder)
const error = ref('')
const notice = ref('')
const issueNote = ref('改派接替：按重算结果签发新接力单，旧单留存供查阅。')

const orders = computed(() => app.state.orders)
const currentId = computed(() =>
  orders.value.some(order => order.id === selectedRef.value) ? selectedRef.value : (orders.value[0]?.id ?? ''),
)
const order = computed(() => orders.value.find(row => row.id === currentId.value))
const reassignment = computed(() => app.state.reassignments.find(row => row.orderId === currentId.value))
const archived = computed(() => !!order.value?.supersededBy)
const successor = computed(() => orders.value.find(row => row.id === order.value?.supersededBy))
const canOperate = computed(() => app.state.role !== 'reader')
const canSign = computed(() => app.state.role === 'reviewer')

function chooseOrder(event: Event) {
  selectedRef.value = (event.target as HTMLSelectElement).value
  error.value = ''
  notice.value = ''
}

function viewSuccessor() {
  if (order.value?.supersededBy) selectedRef.value = order.value.supersededBy
}

function loadDemo() {
  error.value = ''
  notice.value = ''
  const result = workspace.loadDemoBaseline()
  if (result) error.value = result
  else {
    selectedRef.value = ''
    notice.value = '已载入演练基线：按「临时单冷箱」方案签发的接力单，箱里已有货。'
  }
}

function apply() {
  if (!order.value) return
  error.value = ''
  notice.value = ''
  const result = workspace.applyReassignment(order.value.id)
  if (result) error.value = result
  else notice.value = '重算完成：保留行仍在原箱，取消／超期行已转待卸并继续占位，剩余箱位已用余货补配。'
}

function issue() {
  if (!reassignment.value) return
  error.value = ''
  notice.value = ''
  const result = workspace.issueReassignment(reassignment.value.id, issueNote.value)
  if (result) {
    error.value = result
    return
  }
  selectedRef.value = ''
  notice.value = '新接力单已签发并接替旧单；旧单转为只读档案，仅供查阅。'
}
</script>

<template>
  <section class="reassign-section" data-testid="reassign-panel" aria-labelledby="reassign-heading">
    <div class="section-title-row">
      <h2 id="reassign-heading">装卸登记与改派</h2>
      <p>接力单签发后在本页登记装卸与提货点变更；重算遵循「留原箱、待卸仍占位、余货补配、旧单查阅」。</p>
    </div>

    <section v-if="!orders.length" class="panel reassign-empty" data-testid="reassign-empty">
      <h3>还没有已签发的接力单</h3>
      <p>先在上方选择方案运行「计算配箱」，再到「接力交接」切换复核员签发接力单；签发后这里会出现箱内清单与装卸登记。</p>
      <div class="actions">
        <AppButton primary data-testid="load-demo-baseline" @click="loadDemo">载入演练基线（已签单冷箱接力单）</AppButton>
        <RouterLink class="app-link" to="/handoff">前往接力交接签发 →</RouterLink>
      </div>
      <p v-if="error" class="feedback" role="alert" data-testid="reassign-error">{{ error }}</p>
    </section>

    <template v-else-if="order">
      <section class="panel order-bar">
        <div class="order-bar-left">
          <label class="field order-select-field"><span>当前接力单档案</span>
            <select data-testid="order-select" :value="currentId" @change="chooseOrder">
              <option v-for="row in orders" :key="row.id" :value="row.id" :data-testid="'order-option-' + row.id">
                {{ row.code }} · {{ row.scenario }} · {{ row.kind === 'replacement' ? '改派新单' : '原始单' }}{{ row.supersededBy ? ' · 已被接替' : ' · 执行中' }}
              </option>
            </select>
          </label>
          <div class="order-meta">
            <StatusPill :tone="archived ? 'neutral' : 'good'" data-testid="order-status-pill">
              {{ archived ? '旧单 · 仅供查阅' : (reassignment?.stage === 'issued' ? '已出改派新单' : '执行中') }}
            </StatusPill>
            <small>{{ rowTime(order.at) }} 签发 · {{ order.lines.length }} 条箱位行 · {{ order.note }}</small>
          </div>
        </div>
        <div class="order-bar-right">
          <RouterLink class="app-link" to="/handoff">接力交接档案 →</RouterLink>
        </div>
      </section>

      <section v-if="archived" class="archive-banner" role="status" data-testid="order-archived-banner">
        <strong>旧单 {{ order.code }} 已被新单{{ successor ? ' ' + successor.code : '' }} 接替，只供查阅。</strong>
        <span>变更、重算、装卸与领取登记均已锁定；历史装卸进度与领取凭证保留在本页和导出凭证中。</span>
        <AppButton class="small-button" data-testid="view-new-order" @click="viewSuccessor">查看接替新单</AppButton>
      </section>

      <p v-if="error" class="feedback reassign-feedback" role="alert" data-testid="reassign-error">{{ error }}</p>
      <p v-if="notice" class="notice-line" role="status" data-testid="reassign-notice">{{ notice }}</p>

      <section v-if="reassignment" class="panel reassign-summary" data-testid="reassign-summary">
        <div class="summary-stat"><strong>{{ reassignment.plan.lines.filter(l => l.placement === 'kept').reduce((s, l) => s + l.units, 0) }} 份</strong><span>仍能交接 · 留在原箱</span></div>
        <div class="summary-stat warn"><strong>{{ reassignment.pendingUnits }} 份</strong><span>取消／超期 · 转待卸（卸前仍占位）</span></div>
        <div class="summary-stat good"><strong>{{ reassignment.topupUnits }} 份</strong><span>未领走余货 · 补配剩余箱位</span></div>
        <div class="summary-stat"><strong>{{ reassignment.stoppedUnits }} 份</strong><span>立即停领</span></div>
        <div class="summary-stat"><strong>{{ reassignment.unmetUnits }} 份</strong><span>补配后仍待协调</span></div>
        <small class="summary-meta">重算版本 v{{ reassignment.revision }} · {{ rowTime(reassignment.updatedAt) }} · 重试同一改派不会重复占位或出单</small>
      </section>

      <div class="reassign-grid">
        <aside class="reassign-side">
          <ChangeDesk :key="'change-' + order.id" :order-id="order.id" />
          <PickupBoard :order-id="order.id" />

          <section class="panel reassign-card issue-card" data-testid="issue-card">
            <h2>签发改派新单</h2>
            <p class="card-hint">重算与装卸登记完成后，由复核员签发新单接替旧单；新单只含留原箱与补配行，待卸行不进入新单。</p>
            <label class="field"><span>新单交接说明</span>
              <textarea v-model="issueNote" rows="2" data-testid="issue-note" :disabled="!canSign || archived"></textarea>
            </label>
            <div class="actions action-row">
              <AppButton v-if="!reassignment" primary data-testid="apply-reassign-top" :disabled="!canOperate || archived" @click="apply">重算改派</AppButton>
              <AppButton v-else primary data-testid="apply-reassign" :disabled="!canOperate || archived" @click="apply">
                重试重算（幂等）
              </AppButton>
              <AppButton primary data-testid="issue-new-order" :disabled="!canSign || !reassignment || archived || reassignment.stage === 'issued'" @click="issue">
                {{ reassignment?.stage === 'issued' ? '新单已签发' : '签发新单接替' }}
              </AppButton>
            </div>
            <p v-if="app.state.role !== 'reviewer'" class="role-hint">签发新单需要复核员身份，请在右上角切换演示身份。</p>
            <p v-else-if="!reassignment" class="role-hint">请先登记变更（或直接重算）生成改派方案，再签发新单。</p>
            <p v-if="reassignment?.newOrderId" class="saved-note" data-testid="new-order-issued">
              新单已签发：{{ orders.find(row => row.id === reassignment?.newOrderId)?.code ?? reassignment.newOrderId.slice(0, 8) }}。
              <RouterLink class="app-link" to="/handoff">到接力交接查看/导出 →</RouterLink>
            </p>
          </section>
        </aside>

        <BoxBoard :order-id="order.id" />
      </div>

      <section class="panel rule-panel" aria-label="改派规则">
        <h2>本次改派执行口径</h2>
        <ol class="rule-list">
          <li>仍能交接（改时后不早于供货期限）的货<strong>留在原箱</strong>，箱号、批次与占位不变。</li>
          <li>取消或改时后超期的货转<strong>待卸</strong>；登记卸箱前始终占原箱位，<strong>不拨给别处</strong>。</li>
          <li>剩余箱位仅用<strong>未领走的余货</strong>补配；类目匹配、容积向上取整与<strong>供货期限照旧</strong>。</li>
          <li>改派期间未受影响的提货点<strong>照常凭旧单领货</strong>；取消或超期部分<strong>立即停领</strong>。</li>
          <li>新单接替后旧单<strong>只供查阅</strong>；装卸进度实时写入浏览器存储，中断刷新可恢复；重试改派不重复占位或出单。</li>
        </ol>
      </section>
    </template>
  </section>
</template>

<style scoped>
.reassign-section { margin-top: 26px; display: grid; gap: 16px; }
.section-title-row h2 { font-size: clamp(24px, 2.4vw, 32px); margin-bottom: 6px; }
.section-title-row p { max-width: 90ch; margin: 0; }
.reassign-empty { display: grid; gap: 12px; justify-items: start; }
.reassign-empty h3 { margin-bottom: 0; }
.reassign-empty p { max-width: 72ch; margin: 0; }
.order-bar { display: flex; align-items: center; justify-content: space-between; gap: 18px; flex-wrap: wrap; }
.order-bar-left { display: flex; align-items: end; gap: 16px; flex-wrap: wrap; flex: 1; min-width: 0; }
.order-select-field { min-width: min(420px, 100%); flex: 1; }
.order-meta { display: grid; gap: 5px; padding-bottom: 2px; }
.order-meta small { color: var(--muted); font-size: 12px; max-width: 60ch; overflow-wrap: anywhere; }
.archive-banner { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; border: 1px solid var(--line); background: var(--panel-strong); padding: 13px 17px; }
.archive-banner strong { color: var(--fg); }
.archive-banner span { color: var(--muted); font-size: 13px; flex: 1; min-width: 240px; }
.small-button { min-height: 31px; padding-inline: 10px !important; font-size: 12px !important; }
.reassign-feedback { margin: 0; }
.notice-line { margin: 0; font-size: 14px; color: var(--good); }
.reassign-summary { display: flex; align-items: stretch; gap: 1px; background: var(--line); padding: 0; flex-wrap: wrap; }
.summary-stat { flex: 1 1 150px; background: var(--panel); padding: 14px 16px; display: grid; gap: 3px; }
.summary-stat strong { font: 600 clamp(20px, 2vw, 28px) var(--code); color: var(--accent); }
.summary-stat span { font-size: 12.5px; color: var(--muted); }
.summary-stat.warn strong { color: var(--warn); }
.summary-stat.good strong { color: var(--good); }
.summary-meta { flex-basis: 100%; background: var(--panel); padding: 8px 16px 12px; color: var(--muted); font-size: 12px; }
.reassign-grid { display: grid; grid-template-columns: minmax(300px, 380px) minmax(0, 1fr); gap: 20px; align-items: start; }
.reassign-side { display: grid; gap: 18px; }
.reassign-card { display: grid; gap: 12px; }
.issue-card .card-hint { font-size: 13px; margin: 0; }
.role-hint { margin: 0; font-size: 12.5px; color: var(--warn); }
.saved-note { margin: 0; font-size: 13px; color: var(--good); }
.rule-panel { display: grid; gap: 10px; }
.rule-list { margin: 0; padding-left: 22px; display: grid; gap: 7px; color: var(--muted); font-size: 14px; }
.rule-list strong { color: var(--fg); }
@media (max-width: 980px) {
  .reassign-grid { grid-template-columns: minmax(0, 1fr); }
  .order-select-field { min-width: 100%; }
}
</style>
