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
.axis,.goal-summary small { color:var(--muted); line-height:1.6 }
.day-step { flex-wrap:wrap; gap:4px }
.breakdown h3 { font-size:.92rem; margin:0 0 6px }
.breakdown button { width:100%; border:0; justify-content:space-between; text-align:left; padding-inline:0 }
.breakdown button span { overflow-wrap:anywhere }
.breakdown button small { flex:none; color:var(--muted) }
.breakdown button:hover:enabled { color:var(--accent); background:var(--soft) }
.meter { flex-wrap:wrap }
.trend-head, .trend-readout, .goal-summary { min-width:0 }
</style>
