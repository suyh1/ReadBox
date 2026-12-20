import { computed, reactive, ref } from 'vue'
import type { Book } from 'epubjs'
import type Section from 'epubjs/types/section'
import { contentsOf, searchChapter, type Match } from './epub'

type Outline = ReturnType<typeof contentsOf>

export function useOutline(getBook: () => Book | undefined) {
  const toc = ref<Outline>([])
  const folded = ref(new Set<number>())
  const tocQuery = ref('')
  const currentToc = ref(-1)
  const fallback = ref(false)
  function initialize(book: Book, sections: Section[]) {
    toc.value = contentsOf(book, sections)
    fallback.value = !book.navigation.toc.length ||
      toc.value.every((entry, i) => entry.label === '第 ' + (i + 1) + ' 章' && !entry.depth)
  }
  const tocBySection = computed(() => {
    const groups = new Map<number, number[]>()
    toc.value.forEach((entry, i) => {
      const section = entry.href && getBook()?.spine.get(entry.href)
      if (!section) return
      const indices = groups.get(section.index)
      if (indices) indices.push(i)
      else groups.set(section.index, [i])
    })
    return groups
  })
  // Match against the start of the original CFI, including when several headings
  // share one XHTML file. This also works on the detached full-text search document.
  function tocAt(section: number, range?: Range) {
    const indices = tocBySection.value.get(section)
    if (!indices) {
      for (let i = section - 1; i >= 0; i--) {
        const prior = tocBySection.value.get(i)
        if (prior) return prior[prior.length - 1]
      }
      return -1
    }
    let result = indices.find(i => !toc.value[i].href.includes('#')) ?? indices[0]
    const doc = range?.startContainer.ownerDocument
    if (!doc || !range || indices.length === 1) return result
    const start = range.cloneRange()
    start.collapse(true)
    for (const i of indices) {
      const fragment = toc.value[i].href.split('#')[1]
      if (!fragment) continue
      let id = fragment
      try { id = decodeURIComponent(fragment) } catch { /* IDs can contain literal percent signs. */ }
      const anchor = doc.getElementById(id)
      if (anchor && start.comparePoint(anchor, 0) <= 0) result = i
    }
    return result
  }
  function labelFor(index: number, range?: Range) {
    return toc.value[tocAt(index, range)]?.label || '第 ' + (index + 1) + ' 章'
  }
  const visibleToc = computed(() => {
    const term = tocQuery.value.trim().toLocaleLowerCase()
    const matching = new Set<number>()
    if (term) {
      const parents: number[] = []
      toc.value.forEach((entry, i) => {
        parents.length = entry.depth
        if (entry.label.toLocaleLowerCase().includes(term)) {
          for (const parent of parents) matching.add(parent)
          matching.add(i)
        }
        parents.push(i)
      })
    }
    let hiddenBelow = Infinity
    return toc.value.flatMap((entry, index) => {
      if (term) return matching.has(index) ? [{ ...entry, index }] : []
      if (entry.depth > hiddenBelow) return []
      hiddenBelow = folded.value.has(index) ? entry.depth : Infinity
      return [{ ...entry, index }]
    })
  })
  function toggleVolume(index: number) {
    if (folded.value.has(index)) folded.value.delete(index)
    else folded.value.add(index)
  }
  function foldAll() {
    folded.value = folded.value.size ? new Set() :
      new Set(toc.value.flatMap((entry, i) => entry.hasChildren ? [i] : []))
  }
  function openPath() {
    const index = currentToc.value
    if (index < 0) return
    let depth = toc.value[index].depth
    for (let i = index - 1; depth > 0 && i >= 0; i--) {
      if (toc.value[i].depth < depth) {
        folded.value.delete(i)
        depth = toc.value[i].depth
      }
    }
  }
  return { toc, tocQuery, currentToc, fallback, folded, visibleToc, tocAt, labelFor, toggleVolume, foldAll, openPath, initialize }
}

interface Cursor { section: number; offset: number }
const batch = 200

export function useBookSearch(
  getBook: () => Book | undefined,
  chapters: () => Section[],
  labelFor: (index: number, range?: Range) => string,
  clearUnderline: () => void,
) {
  const state = reactive({
    query: '', results: [] as Match[], active: -1, running: false, message: '',
    incomplete: [] as number[], more: false,
  })
  let sequence = 0
  let remaining: Cursor[] = []
  function stop() {
    sequence++
    state.running = false
    state.more = !!remaining.length
    state.message = '已停止，找到 ' + state.results.length + ' 处'
  }
  function reset() {
    stop()
    clearUnderline()
    remaining = []
    Object.assign(state, { results: [], active: -1, incomplete: [], message: '', more: false })
  }
  async function run(action: 'fresh' | 'continue' | 'retry' = 'fresh') {
    const book = getBook()
    const sections = chapters()
    const term = state.query.trim()
    if (!term || !book || state.running) return
    if (action === 'fresh') {
      reset()
      remaining = sections.map(s => ({ section: s.index, offset: 0 }))
    } else if (action === 'retry') {
      remaining.unshift(...state.incomplete.map(section => ({ section, offset: 0 })))
      state.incomplete = []
    }
    const ticket = ++sequence
    state.running = true
    state.more = false
    const limit = state.results.length + batch
    while (remaining.length && state.results.length < limit) {
      const cursor = remaining[0]
      const section = sections[cursor.section]
      const count = limit - state.results.length
      state.message = '正在搜索 ' + (cursor.section + 1) + ' / ' + sections.length
      try {
        // A one-result lookahead distinguishes exactly 200 hits from an unfinished chapter.
        const matches = await searchChapter(book, section, term, count + 1, labelFor, cursor.offset)
        if (ticket !== sequence) return
        if (matches.length > count) {
          cursor.offset = matches[count - 1].offset
          matches.pop()
        } else remaining.shift()
        const active = state.results[state.active]
        const at = state.results.findIndex(m => m.section > cursor.section)
        if (at >= 0) state.results.splice(at, 0, ...matches)
        else state.results.push(...matches)
        if (active) state.active = state.results.indexOf(active)
      } catch {
        if (ticket !== sequence) return
        state.incomplete.push(cursor.section)
        remaining.shift()
      }
      if (remaining.length && remaining.length % 8 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0))
        if (ticket !== sequence) return
      }
    }
    state.running = false
    state.more = !!remaining.length
    state.message = (state.more ? '已找到 ' : '找到 ') + state.results.length + ' 处'
  }
  return { state, run, stop, reset }
}

// In scrolled-doc mode epub.js next()/prev() select a different spine item.
// Move the actual reading container first, keeping a line of context.
export function scrollScreen(area: HTMLElement, next: boolean) {
  const container = area.querySelector<HTMLElement>('.epub-container')
  if (!container) return false
  const y = container.scrollTop
  const max = container.scrollHeight - container.clientHeight
  if (next ? y >= max - 1 : y <= 1) return false
  const doc = area.querySelector('iframe')?.contentDocument
  const text = doc?.querySelector('p') ?? doc?.body
  const line = text && doc?.defaultView ? parseFloat(doc.defaultView.getComputedStyle(text).lineHeight) : 0
  const distance = Math.max(1, container.clientHeight - Math.ceil(line || 30))
  container.scrollTop = Math.max(0, Math.min(max, y + (next ? distance : -distance)))
  return true
}

export function seekScreen(area: HTMLElement, page: number, spread: boolean, scroll: boolean, rtl: boolean) {
  const container = area.querySelector<HTMLElement>('.epub-container')
  if (!container) return
  const i = Math.max(0, page - 1)
  if (scroll || container.scrollHeight > container.clientHeight + 1) {
    container.scrollTop = i * container.clientHeight
  } else {
    const width = container.clientWidth
    container.scrollLeft = Math.floor(i / (spread ? 2 : 1)) * width * (rtl ? -1 : 1)
  }
}
