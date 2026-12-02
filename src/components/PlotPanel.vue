<script setup lang="ts">
import { computed } from 'vue'
import { boundedMarks, chartScale } from '../core/plot'
import type { Plot } from '../core/types'
import { numberLabel } from '../core/workspace'

const props = defineProps<{ plot: Plot }>()
const rows = computed(() => {
  const scale = chartScale(props.plot)
  const start = scale(0) * 100
  return boundedMarks(props.plot).map(mark => {
    const position = scale(mark.value) * 100
    return {
      ...mark,
      title: [mark.label, mark.group].filter(Boolean).join(' · '),
      fill: { left: Math.min(start, position) + '%', width: Math.abs(position - start) + '%' },
      limitStyle: mark.limit === undefined ? undefined : { left: 'min(calc(100% - 2px), ' + (scale(mark.limit) * 100) + '%)' },
    }
  })
})
</script>

<template>
  <figure class="plot" :data-variant="plot.variant">
    <figcaption>{{ plot.title }}<span class="chart-unit">{{ plot.unit }}</span></figcaption>
    <p v-if="!plot.marks.length">当前输入没有可绘制的数据。</p>
    <ol class="plot-list"><li v-for="(mark, index) in rows" :key="index" class="plot-row">
      <span :title="mark.title">{{ mark.label }}</span>
      <span class="track" aria-hidden="true"><span class="track-fill" :style="mark.fill" /><span v-if="mark.limitStyle" class="track-limit" :style="mark.limitStyle" /></span>
      <output>{{ numberLabel(mark.value) }}</output>
    </li></ol>
    <small v-if="plot.marks.length > 12">展示前 12 项，完整发现见下方和导出文件。</small>
  </figure>
</template>
