import type { ObjectDirective } from 'vue'

const listeners = new WeakMap<HTMLElement, AbortController>()
export const vTilt: ObjectDirective<HTMLElement> = {
  mounted(el) {
    const controller = new AbortController()
    listeners.set(el, controller)
    const options = { signal: controller.signal, passive: true }
    function reset() {
      el.classList.remove('tracking')
      el.style.removeProperty('--tilt-x')
      el.style.removeProperty('--tilt-y')
    }
    function track(event: PointerEvent) {
      if (!event.isPrimary || matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const rect = el.getBoundingClientRect()
      const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
      const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
      el.style.setProperty('--tilt-x', (0.5 - y) * 7 + 'deg')
      el.style.setProperty('--tilt-y', (x - 0.5) * 7 + 'deg')
      el.style.setProperty('--light-x', x * 100 + '%')
      el.style.setProperty('--light-y', y * 100 + '%')
      el.classList.add('tracking')
    }
    el.addEventListener('pointerdown', track, options)
    el.addEventListener('pointermove', track, options)
    for (const type of ['pointerleave', 'pointerup', 'pointercancel']) el.addEventListener(type, reset, options)
  },
  unmounted(el) {
    listeners.get(el)?.abort()
    listeners.delete(el)
  },
}
