import { onBeforeUnmount, onMounted, ref } from 'vue'
import { saveReadingTime } from './library'

export function localDay(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

// Walk local midnights so daylight-saving changes and overnight sessions are counted correctly.
export function addInterval(days: Map<string, number>, end: number, ms: number) {
  const start = end - ms
  while (end > start) {
    const date = new Date(end - 1)
    const key = localDay(date)
    const from = Math.max(start, date.setHours(0, 0, 0, 0))
    days.set(key, (days.get(key) || 0) + end - from)
    end = from
  }
}

export function duration(ms: number) {
  if (ms > 0 && ms < 1000) return '不足 1 秒'
  const seconds = Math.floor(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return hours ? hours + ' 小时 ' + minutes % 60 + ' 分钟'
    : minutes ? minutes + ' 分 ' + seconds % 60 + ' 秒' : seconds + ' 秒'
}

export function useReadingTime(id: string, onFailure: () => void) {
  const elapsed = ref(0)
  let started: number | undefined
  let ready = false
  let suspended = false
  let pending = new Map<string, number>()
  let ticks = 0
  let interval = 0
  let desktopActive = false
  let stopObserving: (() => void) | undefined
  function tick() {
    if (started === undefined) return
    const now = performance.now()
    const previous = Math.floor(elapsed.value)
    elapsed.value += now - started
    addInterval(pending, Date.now(), Math.floor(elapsed.value) - previous)
    started = now
  }
  function save() {
    if (!pending.size) return
    const batch = pending
    pending = new Map()
    void saveReadingTime(id, batch).catch(() => {
      for (const [day, ms] of batch) pending.set(day, (pending.get(day) || 0) + ms)
      onFailure()
    })
  }
  function visibility() {
    tick()
    if (ready && !suspended && !document.hidden && (window.readbox ? desktopActive : document.hasFocus())) started = performance.now()
    else { started = undefined; save() }
  }
  function stopClock() {
    tick()
    started = undefined
    save()
  }
  onMounted(() => {
    stopObserving = window.readbox?.onWindowActivity(active => {
      desktopActive = active
      visibility()
    })
    interval = window.setInterval(() => {
      tick()
      if (++ticks % 5 === 0) save()
    }, 1000)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('focus', visibility)
    window.addEventListener('blur', visibility)
    window.addEventListener('pagehide', stopClock)
    window.addEventListener('pageshow', visibility)
  })
  onBeforeUnmount(() => {
    stopClock()
    stopObserving?.()
    clearInterval(interval)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('focus', visibility)
    window.removeEventListener('blur', visibility)
    window.removeEventListener('pagehide', stopClock)
    window.removeEventListener('pageshow', visibility)
  })
  return {
    elapsed,
    start() { ready = true; visibility() },
    pause() { suspended = true; stopClock() },
    resume() { suspended = false; visibility() },
  }
}
