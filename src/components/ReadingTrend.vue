<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ArrowUpRight, ChevronLeft, ChevronRight, Timer } from '@lucide/vue'
import { localDay, duration } from '../reader/reading-time'
import { readingDaysSince } from '../reader/library'

const props = defineProps<{ goal: number; summary?: boolean }>()
const emit = defineEmits<{ editGoal: [button: HTMLElement]; open: [] }>()
const period = ref(7)
const index = ref(6)
const today = ref(localDay(new Date()))
const totals = ref(new Map<string, number>())
const state = ref<'loading' | 'ready' | 'error'>('loading')
const dates = computed(() => Array.from({ length: period.value }, (_, i) => {
  const date = new Date(today.value + 'T12:00:00')
  date.setDate(date.getDate() - period.value + i + 1)
  return localDay(date)
}))
const values = computed(() => dates.value.map(date => totals.value.get(date) || 0))
const peak = computed(() => Math.max(60000, ...values.value))
const points = computed(() => values.value.map((ms, i) => ({
  x: i * 300 / (period.value - 1), y: 55 - 48 * ms / peak.value,
})))
const line = computed(() => points.value.map(p => p.x + ',' + p.y).join(' '))
const selected = computed(() => dates.value[index.value])
const selectedMs = computed(() => values.value[index.value])
const minutes = computed(() => Math.floor(selectedMs.value / 60000))
const seconds = computed(() => String(Math.floor(selectedMs.value / 1000) % 60).padStart(2, '0'))
const goalMinutes = computed(() => Math.floor((totals.value.get(today.value) || 0) / 60000))
const remaining = computed(() => Math.max(0, props.goal - goalMinutes.value))
const prettyDate = (date: string) => Number(date.slice(5, 7)) + '月' + Number(date.slice(-2)) + '日'

function changePeriod(days: number) {
  period.value = days
  index.value = days - 1
}
let generation = 0
async function refresh() {
  const ticket = ++generation
  const now = new Date()
  const start = new Date(now)
  start.setDate(start.getDate() - 29)
  try {
    const entries = await readingDaysSince(localDay(start))
    if (ticket !== generation) return
    totals.value = new Map(entries.map(({ date, ms }) => [date, ms]))
    today.value = localDay(now)
    state.value = 'ready'
  } catch {
    if (ticket === generation) state.value = 'error'
  }
}
function resume() {
  if (!document.hidden) void refresh()
}
let timer: number
onMounted(() => {
  void refresh()
  document.addEventListener('visibilitychange', resume)
  window.addEventListener('pageshow', resume)
  timer = window.setInterval(() => { if (today.value !== localDay(new Date())) resume() }, 30000)
})
onUnmounted(() => {
  generation++
  clearInterval(timer)
  document.removeEventListener('visibilitychange', resume)
  window.removeEventListener('pageshow', resume)
})
</script>
<template>
  <section id="trend" class="trend" :class="{ summary }" aria-labelledby="trend-title">
    <header class="trend-head">
      <h2 id="trend-title"><Timer v-if="summary" />{{ summary ? '今日阅读' : '每日阅读时长' }}</h2>
      <button v-if="summary" class="icon" aria-label="查看阅读足迹" @click="emit('open')"><ArrowUpRight /></button>
      <div v-else class="periods" role="group" aria-label="统计范围">
        <button v-for="days in [7, 30]" :key="days" :aria-pressed="period === days" @click="changePeriod(days)">{{ days }} 天</button>
      </div>
    </header>
    <div v-if="state === 'ready'" class="trend-body">
      <div class="trend-readout">
        <small v-if="!summary">{{ selected === today ? '今天' : prettyDate(selected) }}</small>
        <div class="meter" :aria-label="duration(selectedMs)" role="img">
          <template v-for="(part, i) in [String(minutes), seconds]" :key="i">
            <span v-for="(digit, place) in part" :key="part.length - place" class="digit" aria-hidden="true">
              <span :style="{ transform: 'translateY(-' + Number(digit) + 'em)' }">
                <i v-for="n in 10" :key="n">{{ n - 1 }}</i>
              </span>
            </span><small aria-hidden="true">{{ i ? '秒' : '分' }}</small>
          </template>
        </div>
      </div>
      <div v-if="!summary" class="trend-graph">
        <div class="plot">
          <svg viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden="true">
            <path class="gridline" d="M0 7H300 M0 31H300 M0 55H300" />
            <polygon :points="'0,59 ' + line + ' 300,59'" />
            <polyline :points="line" />
            <path class="cursor" :d="'M' + points[index].x + ' 0 V60'" />
          </svg>
          <span class="point" :style="{ left: points[index].x / 3 + '%', top: points[index].y / 60 * 100 + '%' }"></span>
          <input :key="period" v-model.number="index" type="range" min="0" :max="period - 1" step="1" aria-label="查看每日阅读时长"
            :aria-valuetext="prettyDate(selected) + '，' + duration(selectedMs)" />
        </div>
        <small class="axis"><span>{{ prettyDate(dates[0]) }}</span><span>今天</span></small>
      </div>
      <div v-if="!summary" class="day-step">
        <button class="icon" aria-label="前一天" :disabled="index === 0" @click="index--"><ChevronLeft /></button>
        <span>{{ prettyDate(selected) }}</span>
        <button class="icon" aria-label="后一天" :disabled="index === period - 1" @click="index++"><ChevronRight /></button>
      </div>
      <div class="goal-summary">
        <label v-if="summary" for="today-progress">{{ remaining ? '距离今日目标还差 ' + remaining + ' 分钟' : '今天的阅读目标已完成' }}</label>
        <label v-else for="today-progress">今日目标进度 · {{ goalMinutes }} / {{ goal }} 分钟</label>
        <progress id="today-progress" :value="goalMinutes" :max="goal" aria-label="今日目标进度"></progress>
        <button data-panel="goal" class="goal-pill" aria-label="设置每日阅读目标" @click="emit('editGoal', $event.currentTarget as HTMLElement)">
          {{ goalMinutes >= goal ? '今日已达标' : '每日目标' }} · {{ goal }} 分钟
        </button>
      </div>
    </div>
    <div v-else-if="state === 'loading'" class="trend-skeleton skeleton" role="status" aria-label="正在读取阅读足迹"></div>
    <p v-else role="status">无法读取阅读足迹。<button @click="refresh">重试</button></p>
  </section>
</template>
<style scoped>
.trend { grid-column: 1 / -1; min-width: 0; scroll-margin-top: 80px; background: var(--panel); border: 1px solid var(--line); border-radius: 18px; padding: clamp(18px, 3vw, 32px); }
.trend-head, .axis { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.periods { display: flex; gap: 2px; padding: 3px; background: var(--soft); border-radius: 22px; }
.periods button { min-height: 44px; padding: 3px 12px; font-size: .8rem; background: transparent; border: 0; border-radius: inherit; }
.periods [aria-pressed=true] { background: var(--panel); box-shadow: 0 1px 3px #24263024; }
.trend-body { display: grid; grid-template-columns: minmax(0,1fr); gap: 14px; align-items: center; margin-top: 10px; }
.meter { display: flex; align-items: baseline; margin: 3px 0 8px; font-size: clamp(1.55rem, 3vw, 2.3rem); line-height: 1; font-variant-numeric: tabular-nums; }
.meter small { font-size: .75rem; margin-inline: 3px 7px; }
.digit { height: 1em; overflow: hidden; display: inline-block; }
.digit > span, .digit i { display: block; height: 1em; font-style: normal; }
@media (prefers-reduced-motion: no-preference) { .digit > span { transition: transform 260ms cubic-bezier(.2,.82,.24,1); } }
.goal-pill { border-radius: 99px; min-height: 44px; padding: 3px 12px; font-size: .8rem; color: var(--accent); background: var(--soft); border-color: transparent; }
.trend-graph { min-width: 0; padding-inline: 8px; }
.plot { position: relative; height: clamp(120px, 20vh, 220px); color: var(--accent); }
.plot svg { display: block; width: 100%; height: 100%; overflow: visible; }
.plot path, .plot polyline { fill: none; stroke: currentColor; vector-effect: non-scaling-stroke; }
.plot polyline { stroke-width: 2; stroke-linejoin: round; }
.plot polygon { fill: currentColor; opacity: .08; }
.plot .gridline { stroke: var(--line); stroke-dasharray: 2 4; }
.cursor { stroke-dasharray: 3 3; }
.point { position: absolute; width: 10px; height: 10px; border: 2px solid var(--panel); border-radius: 100%; background: var(--accent); translate: -50% -50%; pointer-events: none; }
.plot input { position: absolute; inset: 0 -8px; width: calc(100% + 16px); height: 100%; opacity: 0; margin: 0; padding: 0; border: 0; cursor: ew-resize; touch-action: pan-y; }
.plot:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 4px; }
.axis { font-size: .73rem; margin-top: 6px; }
.trend-skeleton { height: 75px; margin-top: 10px; }
h2 { display: flex; align-items: center; gap: .5rem; font-family: inherit; font-size: 1.1rem; }
h2 svg { width: 18px; color: var(--accent); }
.trend-head { flex-wrap: wrap; }
.meter { font: 500 clamp(2.15rem, 4vw, 3.25rem)/1 Georgia, serif; font-variant-numeric: lining-nums tabular-nums; color: var(--accent); }
.day-step { display: flex; justify-content: center; align-items: center; gap: 12px; color: var(--muted); }
.goal-summary { display: grid; gap: 8px; padding-top: 14px; border-top: 1px solid var(--line); color: var(--muted); font-size: .86rem; }
.goal-summary progress { width: 100%; height: 5px; border: 0; background: var(--soft); border-radius: 12px; overflow: hidden; accent-color: var(--accent); }
progress::-webkit-progress-bar { background: var(--soft); }
progress::-webkit-progress-value { background: var(--accent); }
progress::-moz-progress-bar { background: var(--accent); }
.goal-pill { justify-self: start; min-height: 44px; }
.summary { grid-column: auto; display: flex; flex-direction: column; padding: clamp(16px, 2vw, 26px); }
.summary .trend-head { gap: 3px; }
.summary .trend-head .icon { border-radius: 50%; background: var(--soft); }
.summary .trend-body { flex: 1; align-content: space-between; gap: 12px; }
.summary .goal-summary { border: 0; padding: 0; }
@media (max-width: 740px) {
  .trend:not(.summary) .goal-summary { grid-row: 2; }
}
</style>
