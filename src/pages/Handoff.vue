<script setup lang="ts">
import { computed, ref } from 'vue'
import { exportHandoff } from '../core/exports'
import { meta, rowTime } from '../core/workspace'
import { useWorkspace, workspace } from '../store'
import ResultPanel from '../components/ResultPanel.vue'
import SectionHead from '../components/SectionHead.vue'

const app = useWorkspace()
const selected = ref('')
const note = ref('')
const error = ref('')
const run = computed(() => app.state.runs.find(row => row.id === selected.value) ?? app.state.runs[0])
const signed = computed(() => app.state.handoffs.find(item => item.runId === run.value?.id))
const linkedOrder = computed(() => {
  const orderId = signed.value?.orderId
  return app.state.orders.find(order => order.id === orderId)
    ?? app.state.orders.find(order => order.runId === run.value?.id)
})
function choose(id: string) {
  selected.value = id
  note.value = ''
  error.value = ''
}
function doExport() {
  if (run.value) exportHandoff(run.value, signed.value, linkedOrder.value)
}
</script>

<template>
  <main>
    <SectionHead :title="meta.modules[3]" hint="检查输入快照和演算结论，签发并导出交接凭证；改派新单与旧单档案也在这里留痕。" />
    <div v-if="run" class="work-grid">
      <div class="result-stack">
        <section class="panel"><h2>演算历史</h2><div class="run-list">
          <button v-for="row in app.state.runs" :key="row.id" class="run-choice" :aria-pressed="run.id === row.id" @click="choose(row.id)">
            <strong>{{ row.scenario }}</strong><small>{{ rowTime(row.at) }} · {{ row.inputs.length }} 条输入</small>
          </button>
        </div></section>
        <section class="panel">
          <div class="actions"><h2>交接凭证</h2><StatusPill :tone="signed ? 'good' : 'neutral'">{{ signed ? '已签发' : '待签发' }}</StatusPill></div>
          <p v-if="signed" class="signed-note">{{ signed.note }}<br /><small>{{ rowTime(signed.at) }}</small></p>
          <label v-else class="field"><span>交接说明</span><textarea v-model="note" rows="3" :disabled="app.state.role !== 'reviewer'" /></label>
          <div class="actions action-row">
            <AppButton v-if="!signed" primary :disabled="app.state.role !== 'reviewer'" @click="error = workspace.sign(run.id, note)">{{ meta.handoff }}</AppButton>
            <AppButton :disabled="!signed || app.state.role === 'reader'" @click="doExport">导出凭证</AppButton>
          </div>
          <p v-if="error" class="feedback" role="alert">{{ error }}</p>
          <p v-if="!signed && app.state.role !== 'reviewer'">请切换到复核员签发。</p>
        </section>
        <section class="panel" data-testid="order-archive">
          <div class="actions"><h2>接力单档案</h2><StatusPill tone="neutral">{{ app.state.orders.length }} 张</StatusPill></div>
          <p v-if="!app.state.orders.length" class="empty">签发接力单后，箱位清单会在这里归档。</p>
          <div v-else class="run-list">
            <RouterLink v-for="order in app.state.orders" :key="order.id" class="run-choice order-choice"
              :to="'/workbench?order=' + order.id" :data-testid="'order-archive-' + order.id">
              <strong>{{ order.code }} · {{ order.kind === 'replacement' ? '改派新单' : '原始单' }}</strong>
              <small>{{ rowTime(order.at) }} · {{ order.lines.length }} 条箱位行 · {{ order.scenario }}</small>
              <StatusPill :tone="order.supersededBy ? 'neutral' : 'good'">{{ order.supersededBy ? '已被新单接替 · 仅供查阅' : '执行中' }}</StatusPill>
            </RouterLink>
          </div>
          <RouterLink class="app-link action-row" to="/workbench">前往{{ meta.modules[2] }}登记装卸与改派 →</RouterLink>
        </section>
      </div>
      <ResultPanel :result="run.result" />
    </div>
    <section v-else class="empty">暂无结果。<RouterLink class="app-link" to="/workbench">前往{{ meta.modules[2] }}</RouterLink></section>
  </main>
</template>

<style scoped>
.order-choice { display: grid; gap: 5px; }
.order-choice .pill { justify-self: start; }
</style>
