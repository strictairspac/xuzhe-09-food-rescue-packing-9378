import type { Plot } from './types'

export function chartScale(plot: Plot) {
  const values = plot.marks.flatMap(mark => [mark.value, mark.limit ?? mark.value])
  const lo = Math.min(0, ...values)
  const hi = Math.max(0, ...values)
  const size = hi - lo || 1
  return (value: number) => (value - lo) / size
}

export function boundedMarks(plot: Plot) {
  return plot.marks.slice(0, 12)
}
