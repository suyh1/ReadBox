<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ArrowUpRight, ChevronLeft, ChevronRight, Timer } from '@lucide/vue'
import { localDay, duration } from '../reader/reading-time'
import { readingDaysSince, type ReadingDay, type ShelfBook } from '../reader/library'

const props = defineProps<{ goal: number; summary?: boolean; books?: ShelfBook[] }>()
const emit = defineEmits<{ editGoal: [button: HTMLElement]; open: []; read: [book: ShelfBook] }>()
const period = ref(7)
const index = ref(6)
const today = ref(localDay(new Date()))
const totals = ref(new Map<string, ReadingDay>())
const state = ref<'loading' | 'ready' | 'error'>('loading')
const stale = ref(false)
const refreshing = ref(false)
const dates = computed(() => Array.from({ length: period.value }, (_, i) => {
  const date = new Date(today.value + 'T12:00:00')
  date.setDate(date.getDate() - period.value + i + 1)
  return localDay(date)
}))
const values = computed(() => dates.value.map(date => totals.value.get(date)?.ms || 0))
const total = computed(() => values.value.reduce((sum, ms) => ms + sum, 0))
const peak = computed(() => Math.max(60000, Math.ceil(Math.max(...values.value) / 60000) * 60000))
const points = computed(() => values.value.map((ms, i) => ({
  x: i * 300 / (period.value - 1), y: 55 - 48 * ms / peak.value,
})))
const line = computed(() => points.value.map(p => p.x + ',' + p.y).join(' '))
const selected = computed(() => dates.value[index.value])
const selectedMs = computed(() => values.value[index.value])
const minutes = computed(() => Math.floor(selectedMs.value / 60000))
const seconds = computed(() => String(Math.floor(selectedMs.value / 1000) % 60).padStart(2, '0'))
const todayMs = computed(() => totals.value.get(today.value)?.ms ?? 0)
const remaining = computed(() => Math.max(0, props.goal * 60000 - todayMs.value))
const breakdown = computed(() => {
  const lookup = new Map(props.books?.map(book => [book.id, book]))
  return Object.entries(totals.value.get(selected.value)?.byBook ?? {})
    .map(([id, ms]) => ({ id, ms, book: lookup.get(id) })).sort((a, b) => b.ms - a.ms)
})
const rangeHint = ref('')
const prettyDate = (date: string) => Number(date.slice(5, 7)) + '月' + Number(date.slice(-2)) + '日'

function changePeriod(days: number) {
  const oldDate = selected.value
  period.value = days
  const next = dates.value.indexOf(oldDate)
  index.value = Math.max(0, next)
  rangeHint.value = next < 0 ? '所选日期在范围外，已显示第一天。' : ''
}
let generation = 0
async function refresh() {
  if (refreshing.value) return
  refreshing.value = true
  if (state.value === 'error') state.value = 'loading'
  const ticket = ++generation
  const now = new Date()
  const start = new Date(now)
  start.setDate(start.getDate() - 29)
  try {
    const entries = await readingDaysSince(localDay(start))
    if (ticket !== generation) return
    totals.value = new Map(entries.map(day => [day.date, day]))
    const previous = selected.value
    const atEnd = previous === today.value
    today.value = localDay(now)
    if (!atEnd) index.value = Math.max(0, dates.value.indexOf(previous))
    state.value = 'ready'
    stale.value = false
  } catch {
    if (ticket === generation) {
      if (state.value === 'ready') stale.value = true
      else state.value = 'error'
    }
  } finally { refreshing.value = false }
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
      <h2 id="trend-title"><Timer v-if="summary" />{{ summary ? '今日阅读' : '每日阅读时长 · 本机' }}</h2>
      <button v-if="summary" class="icon" aria-label="查看阅读足迹" @click="emit('open')"><ArrowUpRight /></button>
      <div v-else class="periods" role="group" aria-label="统计范围">
        <button v-for="days in [7, 30]" :key="days" :aria-pressed="period === days" @click="changePeriod(days)">{{ days }} 天</button>
      </div>
    </header>
    <div v-if="state === 'ready'" class="trend-body">
      <p v-if="stale" role="status">当前为上次读数。<button :disabled="refreshing" @click="refresh">{{ refreshing ? '更新中…' : '重新读取' }}</button></p>
      <div class="trend-readout">
        <small v-if="!summary">{{ selected === today ? '今天' : prettyDate(selected) }} · 近 {{ period }} 天共 {{ duration(total) }} · 阅读 {{ values.filter(Boolean).length }} 天</small>
        <div class="meter" :aria-label="duration(selectedMs)" role="img">
          <span v-for="(part, i) in [String(minutes), seconds]" :key="i" class="time-part" aria-hidden="true">
            <span v-for="(digit, place) in part" :key="part.length - place" class="digit">
              <span :style="{ transform: 'translateY(-' + Number(digit) + 'em)' }">
                <i v-for="n in 10" :key="n">{{ n - 1 }}</i>
              </span>
            </span><small>{{ i ? '秒' : '分' }}</small>
          </span>
        </div>
      </div>
      <div v-if="!summary" class="trend-graph">
        <small v-if="!total">这段时间暂无记录。打开一本书后开始计时。</small>
        <small class="axis"><span>{{ peak / 60000 }} 分钟</span><span v-if="rangeHint" role="status">{{ rangeHint }}</span></small>
        <div class="plot">
          <svg viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden="true">
            <path class="gridline" d="M0 7H300 M0 31H300 M0 55H300" />
            <polygon :points="'0,59 ' + line + ' 300,59'" />
            <polyline :points="line" />
            <path class="cursor" :d="'M' + points[index].x + ' 0 V60'" />
          </svg>
          <span class="point" :style="{ left: points[index].x / 3 + '%', top: points[index].y / 60 * 100 + '%' }"></span>
          <input :key="period" v-model.number="index" type="range" min="0" :max="period - 1" step="1" aria-label="查看每日阅读时长" @input="rangeHint = ''"
            :aria-valuetext="prettyDate(selected) + '，' + duration(selectedMs)" />
        </div>
        <small class="axis"><span>{{ prettyDate(dates[0]) }}</span><span>今天</span></small>
      </div>
      <div v-if="!summary" class="day-step">
        <button class="icon" aria-label="前一天" :disabled="index === 0" @click="index--; rangeHint = ''"><ChevronLeft /></button>
        <span>{{ prettyDate(selected) }}</span>
        <button class="icon" aria-label="后一天" :disabled="index === period - 1" @click="index++; rangeHint = ''"><ChevronRight /></button>
        <button class="quiet" :disabled="selected === today" @click="index = period - 1; rangeHint = ''">回今天</button>
      </div>
      <section v-if="!summary && breakdown.length" class="breakdown">
        <h3>{{ prettyDate(selected) }}读过的书</h3>
        <button v-for="entry in breakdown" :key="entry.id" :disabled="!entry.book" @click="entry.book && emit('read', entry.book)">
          <span>{{ entry.book?.title || '已移除的书籍' }}</span><small>{{ duration(entry.ms) }}</small>
        </button>
      </section>
      <div class="goal-summary">
        <template v-if="goal > 0">
          <label for="today-progress">{{ summary ? '' : '今天已读 ' + duration(todayMs) + ' · ' }}{{ remaining ? '还差 ' + duration(Math.ceil(remaining / 1000) * 1000) : '今日目标已完成' }}</label>
          <progress id="today-progress" :value="todayMs" :max="goal * 60000" :aria-valuetext="duration(todayMs) + ' / ' + goal + ' 分钟'" aria-label="今日目标进度"></progress>
        </template>
        <button data-panel="goal" class="goal-pill" aria-label="设置每日阅读目标" @click="emit('editGoal', $event.currentTarget as HTMLElement)">
          {{ goal ? '每日目标 · ' + goal + ' 分钟' : '设置每日目标' }}
        </button>
        <small v-if="!summary">仅统计本机阅读。窗口失焦或隐藏时暂停，跨日按当地时间分开。移除书籍后保留当日总时长。早期记录可能没有分书明细。</small>
      </div>
    </div>
    <div v-else-if="state === 'loading'" class="trend-skeleton skeleton" role="status">正在读取阅读足迹…</div>
    <p v-else role="status">无法读取阅读足迹。<button @click="refresh">重试</button></p>
  </section>
</template>
<style scoped>
.trend {
  --meter-size: clamp(1.875rem, 3vw, 2.125rem);
  --summary-size: clamp(1.625rem, 2.5vw, 1.8125rem);
  grid-column: 1 / -1;
  min-width: 0;
  scroll-margin-top: 64px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: clamp(14px, 2vw, 22px);
  font-variant-numeric: tabular-nums;
}
.trend-head, .axis { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.trend-head { flex-wrap: wrap; }
.trend-head h2 { display: flex; align-items: center; gap: 6px; font: 600 var(--ui-lead)/1.4 var(--sans); letter-spacing: 0; }
.trend-head h2 svg { width: var(--icon-size); height: var(--icon-size); color: var(--accent); }
.periods { display: flex; gap: 2px; padding: 2px; background: var(--soft); border-radius: calc(var(--control-radius) + 2px); }
.periods button {
  min-width: var(--hit-size);
  padding: 2px 10px;
  font-size: var(--ui-meta);
  background: transparent;
  border: 0;
}
.periods [aria-pressed=true] { background: var(--panel); color: var(--accent); font-weight: 600; box-shadow: 0 1px 3px #24263024; }
.trend-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; align-items: center; margin-top: 8px; }
.trend-readout small, .goal-summary small, .axis { color: var(--muted); line-height: 1.55; }
.meter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin-block: 4px 0;
  color: var(--accent);
  font-size: var(--meter-size);
  font-weight: 550;
  line-height: 1;
}
.time-part { display: inline-flex; align-items: flex-end; }
.time-part small { margin: 0 0 .12em 3px; font-size: var(--ui-meta); font-weight: 400; line-height: 1.15; }
.digit { height: 1em; overflow: hidden; }
.digit > span, .digit i { display: block; height: 1em; font-style: normal; }
@media (prefers-reduced-motion: no-preference) {
  .digit > span { transition: transform 260ms cubic-bezier(.2,.82,.24,1); }
}
.trend-graph { min-width: 0; padding-inline: 8px; }
.plot { position: relative; height: clamp(112px, 20vh, 200px); color: var(--accent); }
.plot svg { display: block; width: 100%; height: 100%; overflow: visible; }
.plot path, .plot polyline { fill: none; stroke: currentColor; vector-effect: non-scaling-stroke; }
.plot polyline { stroke-width: 2; stroke-linejoin: round; }
.plot polygon { fill: currentColor; opacity: .08; }
.plot .gridline { stroke: var(--line); stroke-dasharray: 2 4; }
.cursor { stroke-dasharray: 3 3; }
.point { position: absolute; width: 10px; height: 10px; border: 2px solid var(--panel); border-radius: 100%; background: var(--accent); translate: -50% -50%; pointer-events: none; }
.plot input { position: absolute; inset: 0 -8px; width: calc(100% + 16px); height: 100%; opacity: 0; margin: 0; padding: 0; border: 0; cursor: ew-resize; touch-action: pan-y; }
.plot:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 4px; }
.axis { font-size: var(--ui-caption); margin-top: 4px; }
.axis span:first-child { flex-shrink: 0; }
.trend-skeleton { min-height: 60px; margin-top: 8px; padding: 10px; color: var(--muted); border-radius: var(--control-radius); }
.day-step { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 4px; color: var(--muted); font-size: var(--ui-meta); }
.day-step span { min-width: 6em; text-align: center; color: var(--ink); }
.day-step .quiet { min-height: var(--hit-size); color: var(--accent); }
.breakdown h3 { font-size: var(--ui-text); font-weight: 600; margin: 0 0 4px; }
.breakdown button { width: 100%; min-height: var(--row-height); border: 0; justify-content: space-between; text-align: left; padding: 4px 6px; }
.breakdown button span { min-width: 0; overflow-wrap: anywhere; }
.breakdown button small { flex: none; color: var(--muted); }
.breakdown button:hover:enabled { color: var(--accent); background: var(--soft); }
.goal-summary { display: grid; gap: 8px; padding-top: 12px; border-top: 1px solid var(--line); color: var(--muted); }
.goal-summary progress { width: 100%; height: 4px; border: 0; background: var(--soft); border-radius: 12px; overflow: hidden; accent-color: var(--accent); }
progress::-webkit-progress-bar { background: var(--soft); }
progress::-webkit-progress-value { background: var(--accent); }
progress::-moz-progress-bar { background: var(--accent); }
.goal-pill { justify-self: start; border-radius: 99px; padding: 3px 11px; font-size: var(--ui-meta); color: var(--accent); background: var(--soft); border-color: transparent; }
.summary { grid-column: auto; display: flex; flex-direction: column; padding: clamp(14px, 1.5vw, 18px); }
.summary .trend-head { gap: 3px; }
.summary .trend-head .icon { border-radius: 50%; background: var(--soft); }
.summary .trend-body { flex: 1; align-content: space-between; gap: 12px; margin-top: 4px; }
.summary .meter { font-size: var(--summary-size); }
.summary .goal-summary { border: 0; padding: 0; font-size: var(--ui-meta); }
@media (max-width: 899px) {
  .summary { padding-block: 8px 14px; }
  .summary .trend-head .icon { background: transparent; margin-inline-end: -6px; }
  .summary .trend-body { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 0; }
  .summary .trend-body > p, .summary .goal-summary label { flex-basis: 100%; }
  .summary .goal-summary { display: contents; }
  .summary .goal-summary label, .summary progress { order: 1; }
  .summary .goal-summary label { font-size: var(--ui-meta); }
  .summary .goal-pill { margin-left: auto; }
}
@media (max-width: 740px), (pointer: coarse) {
  .trend { --meter-size: clamp(1.625rem, 7vw, 1.75rem); --summary-size: 1.5rem; }
  .periods button { padding-inline: 8px; }
}
@media (pointer: coarse) {
  .periods button, .goal-pill { position: relative; }
  .periods button::after, .goal-pill::after {
    content: '';
    position: absolute;
    inset: calc((var(--control-height) - var(--hit-size)) / 2) 0;
  }
}
</style>
