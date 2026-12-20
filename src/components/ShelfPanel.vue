<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { X } from '@lucide/vue'

const props = defineProps<{ title: string; source?: HTMLElement }>()
const emit = defineEmits<{ dismiss: []; closed: [] }>()
const dialog = ref<HTMLDialogElement>()
const expanded = ref(false)
const dragHeight = ref<number>()
let drag: { id: number; start: number; height: number; y: number; time: number; speed: number } | undefined
let moved = false
let closing = false
let animations: Animation[] = []
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
function animatePanel(reverse: boolean) {
  const panel = dialog.value!
  const source = props.source
  if (reduced() || !source?.isConnected) return
  const from = source.getBoundingClientRect()
  const to = panel.getBoundingClientRect()
  if (!from.width || !to.height) return
  const sx = from.width / to.width
  const sy = from.height / to.height
  const options: KeyframeAnimationOptions = {
    duration: reverse ? 240 : 390, easing: 'cubic-bezier(.22,.78,.18,1)',
  }
  function run(el: HTMLElement, start: Keyframe, end: Keyframe) {
    const animation = el.animate(reverse ? [end, start] : [start, end], options)
    animations.push(animation)
    return animation
  }
  const radius = parseFloat(getComputedStyle(source).borderTopLeftRadius)
  const start = {
    transform: 'translate(' + (from.left - to.left) + 'px,' + (from.top - to.top) + 'px) scale(' + sx + ',' + sy + ')',
    borderRadius: radius / sx + 'px / ' + radius / sy + 'px',
  }
  // Measure both covers before transforming their parent. Account for its scale
  // so the first frame lands on the original cover, even on a narrow sheet.
  const cover = panel.querySelector<HTMLElement>('.cover')
  const original = source.querySelector('.cover')
  if (cover && original) {
    const a = original.getBoundingClientRect(), b = cover.getBoundingClientRect()
    const dx = (a.left - from.left) / sx - (b.left - to.left)
    const dy = (a.top - from.top) / sy - (b.top - to.top)
    run(cover, { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + a.width / (sx * b.width) + ',' + a.height / (sy * b.height) + ')' }, { transform: 'none' })
  }
  for (const item of panel.querySelectorAll<HTMLElement>('[data-reveal], .sheet-header, .grip')) {
    run(item, { opacity: 0 }, { opacity: 1 })
  }
  return run(panel, start, { transform: 'none', borderRadius: getComputedStyle(panel).borderRadius })
}
function stopAnimations() {
  for (const animation of animations) animation.cancel()
  animations = []
}
async function close() {
  if (closing) return
  closing = true
  document.querySelector('.library')?.classList.remove('panel-open')
  let animation: Animation | undefined
  if (animations.some(item => item.playState === 'running') && !reduced()) {
    for (const item of animations) item.reverse()
    animation = animations.at(-1)
  } else {
    stopAnimations()
    animation = animatePanel(true)
  }
  if (animation) await animation.finished.catch(() => {})
  props.source?.classList.remove('morph-source')
  dialog.value?.close()
}
function heights() {
  const max = Math.min(window.innerHeight * .86, 760)
  return { min: Math.min(max, Math.max(384, window.innerHeight * .66)), max }
}
function begin(event: PointerEvent) {
  if (drag || !event.isPrimary || event.button !== 0) return
  moved = false
  const height = dialog.value!.offsetHeight
  drag = { id: event.pointerId, start: event.clientY, y: event.clientY, time: event.timeStamp, speed: 0, height }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
function move(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  const delta = drag.start - event.clientY
  if (Math.abs(delta) > 3) moved = true
  const { min, max } = heights()
  const raw = drag.height + delta
  dragHeight.value = raw > max ? max + (raw - max) * .18 : raw < min ? min + (raw - min) * .22 : raw
  const dt = event.timeStamp - drag.time
  if (dt > 0) drag.speed = (drag.y - event.clientY) / dt
  drag.y = event.clientY
  drag.time = event.timeStamp
}
function end(event: PointerEvent, cancel = false) {
  if (!drag || drag.id !== event.pointerId) return
  if (moved && !cancel) {
    const { min, max } = heights()
    const speed = event.timeStamp - drag.time > 100 ? 0 : Math.max(-3, Math.min(3, drag.speed))
    expanded.value = (dragHeight.value ?? drag.height) + speed * 180 > (min + max) / 2
  }
  dragHeight.value = undefined
  drag = undefined
}
onMounted(() => {
  dialog.value!.showModal()
  animatePanel(false)
  props.source?.classList.add('morph-source')
  document.querySelector('.library')?.classList.add('panel-open')
})
onBeforeUnmount(() => {
  stopAnimations()
  props.source?.classList.remove('morph-source')
  document.querySelector('.library')?.classList.remove('panel-open')
})
defineExpose({ close })
</script>
<template>
  <dialog ref="dialog" class="shelf-panel" :class="{ expanded, dragging: dragHeight !== undefined }"
    :style="{ '--drag-height': dragHeight === undefined ? undefined : dragHeight + 'px' }"
    :aria-label="title" @cancel.prevent="emit('dismiss')" @close="emit('closed')">
    <button class="grip" :aria-label="expanded ? '收起抽屉' : '展开抽屉'" :aria-expanded="expanded"
      @pointerdown="begin" @pointermove="move" @pointerup="end($event)" @pointercancel="end($event, true)"
      @click="if (!moved || $event.detail === 0) expanded = !expanded; moved = false"><span></span></button>
    <header class="sheet-header"><h2>{{ title }}</h2><button class="icon" autofocus aria-label="关闭面板" @click="emit('dismiss')"><X /></button></header>
    <div class="sheet-content"><slot /></div>
  </dialog>
</template>
<style>
.shelf-panel {
  --sheet-gutter: 18px;
  width: min(476px, 92vw);
  padding: 0;
  overflow: hidden;
  transform-origin: top left;
}
.morph-source { opacity: 0; }
.shelf-panel[open] { display: flex; flex-direction: column; }
.sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: none;
  gap: 8px;
  padding: 8px calc(var(--sheet-gutter) - 6px) 8px var(--sheet-gutter);
  border-bottom: 1px solid var(--line);
}
.sheet-header h2 { font: 600 var(--ui-lead)/1.4 var(--sans); letter-spacing: 0; }
.sheet-header .icon { color: var(--muted); }
.sheet-header .icon:hover { background: var(--soft); color: var(--ink); }
.sheet-content {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 14px var(--sheet-gutter) var(--sheet-gutter);
  scroll-padding-block: 12px;
}
.shelf-panel .cover { transform-origin: top left; }
.shelf-panel .grip { display: none; }
@media (prefers-reduced-motion: no-preference) {
  .shelf { transition: transform 350ms cubic-bezier(.22,.78,.18,1); }
  .panel-open .shelf { transform: scale(.987); }
}
@media (max-width: 650px) {
  .shelf-panel { --sheet-gutter: 16px; margin: auto 0 0; width: 100%; max-width: none; max-height: 95dvh; border-radius: 16px 16px 0 0;
    height: var(--drag-height, min(86dvh, 760px, max(384px, 66dvh))); }
  .shelf-panel.expanded { height: var(--drag-height, min(86dvh, 760px)); }
  .shelf-panel .grip { display: grid; flex: none; touch-action: none; place-items: center; margin: 0; width: 100%; min-height: var(--hit-size); border: 0; background: transparent; cursor: ns-resize; }
  .grip span { height: 4px; width: 34px; border-radius: 4px; background: var(--muted); }
  .sheet-header { padding-block: 0 4px; }
  .sheet-content { padding-block: 12px max(16px, env(safe-area-inset-bottom)); }
}
@media (max-width: 650px) and (prefers-reduced-motion: no-preference) {
  .shelf-panel:not(.dragging) { transition: height 340ms cubic-bezier(.2,1.16,.3,1); }
}
</style>
