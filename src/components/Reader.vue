<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Clock3,
  List,
  Search,
  NotebookPen,
  Settings2,
  X,
  Highlighter,
  Maximize,
  PanelRight,
  Volume2,
} from '@lucide/vue'
import type { Book, Contents, Location, Rendition } from 'epubjs'
import type Section from 'epubjs/types/section'
import { openingMarks, openingPosition, scheduleUpload, syncError } from '../reader/sync'
import { changeMarks, markChanges, versionedBook, type MarkChange } from '../reader/marks'
import { duration, useReadingTime } from '../reader/reading-time'
import SyncSettings from './SyncSettings.vue'
import MarqueeTitle from './MarqueeTitle.vue'
import { ExtensionChapterView } from '../reader/extension-view'
import {
  closeBook,
  contentsOf,
  openBook,
  resolveLink,
  searchChapter,
  spineOf,
  type Match,
} from '../reader/epub'
import { readFile, updateBook, type Mark, type ShelfBook } from '../reader/library'

const props = defineProps<{ record: ShelfBook; returnTo: string; targetCfi?: string }>()
const emit = defineEmits<{ close: [] }>()
const viewport = ref<HTMLElement>()
const backButton = ref<HTMLButtonElement>()
const dialog = ref<HTMLDialogElement>()
const panel = ref('')
const loading = ref(true)
const pendingTurns = ref(0)
const error = ref('')
const status = ref('')
const { elapsed, start: startTimer } = useReadingTime(props.record.id, () => {
  status.value = '阅读时长保存失败，请检查存储空间。'
})
let firstLocation = true
let positionTime = 0
const focus = ref(false)
const location = ref<Location>()
const spreadVisible = ref(false)
const chapter = ref('')
const percent = ref(0)
const beforeJump = ref('')
let foundCfi = ''
const toc = ref<ReturnType<typeof contentsOf>>([])
const tocList = ref<HTMLElement>()
const currentToc = ref(-1)
const tocBySection = computed(() => {
  const groups = new Map<number, number[]>()
  toc.value.forEach((entry, i) => {
    const section = entry.href && book?.spine.get(entry.href)
    if (!section) return
    const indices = groups.get(section.index)
    if (indices) indices.push(i)
    else groups.set(section.index, [i])
  })
  return groups
})
const folded = ref(new Set<number>())
const visibleToc = computed(() => {
  let hiddenBelow = Infinity
  return toc.value.flatMap((entry, index) => {
    if (entry.depth > hiddenBelow) return []
    hiddenBelow = folded.value.has(index) ? entry.depth : Infinity
    return [{ ...entry, index }]
  })
})
function toggleVolume(index: number) {
  if (folded.value.has(index)) folded.value.delete(index)
  else folded.value.add(index)
}
const marks = ref<Mark[]>([])
const editBase = ref<Mark[]>([])
const savingMark = ref(false)
const siblings = (mark: Mark) => marks.value.filter(m => m.kind === mark.kind && m.cfi === mark.cfi)
const variants = computed(() => {
  const counts = new Map<string, number>()
  for (const m of marks.value) counts.set(m.kind + m.cfi, (counts.get(m.kind + m.cfi) || 0) + 1)
  return counts
})
const markQuery = ref('')
const markKinds = ['全部', '书签', '划线', '含笔记'] as const
const markKind = ref<(typeof markKinds)[number]>('全部')
const visibleMarks = computed(() => {
  const term = markQuery.value.trim().toLocaleLowerCase()
  return marks.value.filter(mark => {
    if (markKind.value === '书签' && mark.kind !== 'bookmark') return false
    if (markKind.value === '划线' && mark.kind !== 'highlight') return false
    if (markKind.value === '含笔记' && !mark.note.trim()) return false
    return !term || [mark.quote, mark.note, mark.chapter].some(field => field.toLocaleLowerCase().includes(term))
  })
})
const selection = ref<Pick<Mark, 'cfi' | 'quote' | 'chapter'>>()
const note = ref('')
const footnote = ref('')
const query = ref('')
const results = ref<Match[]>([])
const searchState = ref('')
const speak = ref(false)
const voices = ref<SpeechSynthesisVoice[]>([])
const synth = window.speechSynthesis
let book: Book | undefined
let rendition: Rendition | undefined
let sections: Section[] = []
let disposed = false
let searchRun = 0
let utterance: SpeechSynthesisUtterance | undefined
let lastAnchor: Element | null = null

const android = /Android/i.test(navigator.userAgent)
const desktopPages = !!window.readbox || (!android && !/iPad|iPhone|Mobile/i.test(navigator.userAgent))
const minSpreadWidth = 800
const wide = window.matchMedia('(min-width: 960px)')
const wideWindow = ref(wide.matches)
const onWidthChange = () => { wideWindow.value = wide.matches }
const pinned = ref(false)
const dockTab = ref('目录')
const sidebarBody = ref<HTMLElement>()
const docked = computed(() => desktopPages && wideWindow.value && pinned.value && !focus.value)
const indexPanel = computed(() => docked.value ? dockTab.value : panel.value)
async function revealChapter() {
  const index = currentToc.value
  if (indexPanel.value !== '目录' || index < 0) return
  let depth = toc.value[index].depth
  for (let i = index - 1; depth > 0 && i >= 0; i--) {
    if (toc.value[i].depth < depth) {
      folded.value.delete(i)
      depth = toc.value[i].depth
    }
  }
  await nextTick()
  tocList.value?.querySelector('[aria-current="location"]')?.scrollIntoView({ block: 'center', behavior: 'instant' })
}
watch([indexPanel, docked, currentToc], revealChapter, { flush: 'post' })
let observer: ResizeObserver | undefined
watch(docked, open => {
  if (open && dialog.value?.open && ['目录', '书摘'].includes(panel.value)) {
    dockTab.value = panel.value
    dialog.value.close()
    void nextTick(() => sidebarBody.value?.parentElement?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus())
  } else if (!open && sidebarBody.value?.parentElement?.contains(document.activeElement)) {
    void nextTick(() => backButton.value?.focus())
  }
})
function pinSidebar() {
  if (panel.value === '目录' || panel.value === '书摘') dockTab.value = panel.value
  pinned.value = !pinned.value
  dialog.value?.close()
  try { localStorage.setItem('readbox-sidebar', pinned.value ? dockTab.value : '') }
  catch { status.value = '侧栏偏好未能保存。' }
}

const defaults = {
  theme: '跟随系统',
  width: '标准',
  size: 100,
  font: '书籍原样',
  spacing: '原书',
  flow: 'paginated',
}
function readPreferences() {
  try {
    const saved = { ...defaults, ...JSON.parse(localStorage.getItem('reader-preferences') || '{}') }
    if (!desktopPages && saved.flow === 'two-page') saved.flow = 'paginated'
    return saved as typeof defaults
  } catch {
    return { ...defaults }
  }
}
const prefs = ref(readPreferences())
const twoPage = computed(() => desktopPages && prefs.value.flow === 'two-page')
const spread = computed(() => twoPage.value ? 'auto' : 'none')
const flow = computed(() => prefs.value.flow === 'scrolled-doc' ? 'scrolled-doc' : 'paginated')
const maxReadingWidth = computed(() => {
  const pageWidth = prefs.value.width === '窄幅' ? 650 : prefs.value.width === '宽幅' ? 1080 : 850
  return pageWidth * (twoPage.value ? 2 : 1)
})
const visiblePages = computed(() => {
  const loc = location.value
  if (!loc) return ''
  const first = loc.start.displayed.page
  const last = loc.end.displayed.page
  return twoPage.value && loc.start.index === loc.end.index && last > first ? first + '–' + last : first
})
const palettes: Record<string, string[]> = {
  纸白: ['#fcfbf8', '#292a2e'],
  暖纸: ['#eee2cb', '#43392b'],
  夜读: ['#22242a', '#e5e4df'],
}
const appearance = window.matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(appearance.matches)
function updateAppearance() {
  systemDark.value = appearance.matches
}
const theme = computed(() =>
  prefs.value.theme === '跟随系统' ? (systemDark.value ? '夜读' : '纸白') : prefs.value.theme,
)
const colors = computed(() => palettes[theme.value] || palettes['纸白'])
const bookmarked = computed(() =>
  marks.value.some((m) => m.kind === 'bookmark' && m.cfi === location.value?.start.cfi),
)
const tools = [
  { name: '目录', icon: List },
  { name: '书内搜索', icon: Search },
  { name: '书摘', icon: NotebookPen },
  { name: '阅读设置', icon: Settings2 },
]
const toolbarTools = computed(() => docked.value ? tools.filter(t => t.name !== '目录' && t.name !== '书摘') : tools)
function clearStatus() {
  error.value = ''
  status.value = ''
}
function resetSearch() {
  searchRun++
  results.value = []
  searchState.value = ''
}
function labelFor(index: number) {
  const first = tocBySection.value.get(index)?.[0]
  return (first !== undefined && toc.value[first].label) || '第 ' + (index + 1) + ' 章'
}
function tocAt(start: Location['start']) {
  const indices = tocBySection.value.get(start.index)
  if (!indices) {
    // A chapter can continue into spine documents that have no TOC entry of their own.
    for (let i = start.index - 1; i >= 0; i--) {
      const previous = tocBySection.value.get(i)
      if (previous) return previous[previous.length - 1]
    }
    return -1
  }
  if (indices.length === 1) return indices[0]
  const content = (rendition?.getContents() as Contents[] | undefined)?.find(c => c.sectionIndex === start.index)
  const range = content?.range(start.cfi)
  let result = indices.find(i => !toc.value[i].href.includes('#')) ?? indices[0]
  if (!content || !range) return result
  for (const i of indices) {
    const fragment = toc.value[i].href.split('#')[1]
    if (!fragment) continue
    let id = fragment
    try { id = decodeURIComponent(fragment) } catch { /* Some books use literal percent signs in IDs. */ }
    const anchor = content.document.getElementById(id)
    if (anchor && range.comparePoint(anchor, 0) <= 0) result = i
  }
  return result
}
function showPanel(name: string) {
  focus.value = false
  if (docked.value && (name === '目录' || name === '书摘')) {
    if (name === '目录' && dockTab.value === name) void revealChapter()
    dockTab.value = name
    try { localStorage.setItem('readbox-sidebar', name) } catch { /* Keep the session preference. */ }
    return
  }
  panel.value = name
  if (!dialog.value?.open) {
    if (window.location.protocol === 'moz-extension:' && window.location.hash !== '#tools') {
      history.pushState({ tools: true }, '', '#tools')
    }
    dialog.value?.showModal()
  }
  if (name === '书内搜索' || name === '写笔记') {
    void nextTick(() => dialog.value?.querySelector<HTMLElement>('input[type=search], textarea')?.focus())
  }
}
function dismissTool() {
  if (dialog.value?.open) {
    dialog.value.close()
    return true
  }
  if (selection.value) {
    selection.value = undefined
    return true
  }
  if (focus.value) {
    focus.value = false
    return true
  }
  return false
}
defineExpose({ dismissTool })
function afterDialog() {
  if (panel.value === '脚注') (lastAnchor as HTMLElement | null)?.focus?.({ preventScroll: true })
  panel.value = ''
  if (window.location.hash === '#tools') history.back()
}
function stopSpeaking() {
  if (speak.value) synth?.cancel()
  speak.value = false
  utterance = undefined
}
function refreshVoices() {
  voices.value = synth?.getVoices().filter((v) => v.localService) || []
}
function readAloud() {
  if (speak.value) {
    stopSpeaking()
    return
  }
  const start = location.value?.start
  if (!start || !rendition || !voices.value.length) return
  const content = (rendition.getContents() as unknown as Contents[])[0]
  if (!content) return
  const range = content.document.createRange()
  range.selectNodeContents(content.content)
  const here = content.range(start.cfi)
  if (here) range.setStart(here.startContainer, here.startOffset)
  const chunks = range.toString().match(/[^。！？.!?\n]{1,140}[。！？.!?]?/gu) || []
  const language = book?.packaging.metadata.language || 'zh'
  const voice = voices.value.find((v) => v.lang.startsWith(language.split('-')[0])) || voices.value[0]
  let index = 0
  function next() {
    if (!speak.value || index >= chunks.length) {
      stopSpeaking()
      return
    }
    const line = new SpeechSynthesisUtterance(chunks[index++])
    utterance = line
    line.voice = voice
    line.onend = () => {
      if (utterance === line) next()
    }
    line.onerror = () => {
      if (utterance === line) {
        stopSpeaking()
        status.value = '系统语音不可用。'
      }
    }
    synth.speak(line)
  }
  speak.value = true
  dialog.value?.close()
  next()
}
function applyStyle(content: Contents) {
  const p = prefs.value
  const family = p.font === '宋体' ? 'serif' : p.font === '黑体' ? 'sans-serif' : ''
  const night = theme.value === '夜读'
  const css =
    'html,body{background:' +
    colors.value[0] +
    ' !important;color:' +
    colors.value[1] +
    ' !important}' +
    (p.size !== 100 ? 'html{font-size:' + p.size + '% !important}body{font-size:1rem !important}' : '') +
    (family ? 'body,p{font-family:' + family + ' !important}' : '') +
    (p.spacing !== '原书'
      ? 'body,p,li{line-height:' + (p.spacing === '舒展' ? '1.95' : '1.55') + ' !important}'
      : '') +
    (night
      ? 'body :is(p,span,div,h1,h2,h3,h4,li,td,a){color:inherit !important;background-color:transparent !important}'
      : '') +
    'img,svg{max-width:100%}'
  void content.addStylesheetCss(css, 'readbox-preferences')
}
watch(
  [prefs, systemDark],
  ([value]) => {
    try {
      localStorage.setItem('reader-preferences', JSON.stringify(value))
    } catch {
      status.value = '排版偏好未能保存。'
    }
    if (rendition) {
      const current = location.value?.start.cfi
      if (rendition.settings.spread !== spread.value) rendition.spread(spread.value, minSpreadWidth)
      if (rendition.settings.flow !== flow.value) rendition.flow(flow.value)
      for (const c of rendition.getContents() as unknown as Contents[]) applyStyle(c)
      if (current)
        void rendition.display(current).catch(() => {
          error.value = '无法恢复阅读位置。'
        })
    }
  },
  { deep: true, flush: 'post' },
)
function relocated(loc: Location) {
  if (disposed || !loc.start?.cfi) return
  if (location.value?.start.index !== loc.start.index) stopSpeaking()
  const moved = !firstLocation && location.value?.start.cfi !== loc.start.cfi
  if (firstLocation) startTimer()
  firstLocation = false
  location.value = loc
  currentToc.value = tocAt(loc.start)
  chapter.value = toc.value[currentToc.value]?.label || labelFor(loc.start.index)
  const { page, total } = loc.start.displayed
  const progress = loc.atEnd
    ? 100
    : Math.min(99, Math.floor((100 * (loc.start.index + (page - 1) / Math.max(total, 1))) / sections.length))
  percent.value = progress
  const patch = { cfi: loc.start.cfi, chapter: chapter.value, progress, lastRead: Date.now() }
  void updateBook(props.record.id, b => {
    // Keep a completed book in its shelf when its reader revisits an earlier chapter.
    // A user who cleared the flag at the end must reach the end again to set it.
    if ((b.finished === undefined && b.progress === 100) || (b.progress !== 100 && progress === 100)) b.finished = true
    Object.assign(b, patch)
    if (moved) {
      positionTime = Math.max(Date.now(), positionTime + 1, (b.pendingPosition?.updated || 0) + 1)
      b.pendingPosition = {
        id: b.id, cfi: patch.cfi, chapter: patch.chapter, progress,
        updated: positionTime,
      }
    }
  }).then(() => { if (moved) scheduleUpload(disposed ? 'leave' : 'interval') }).catch(() => {
    status.value = '阅读位置保存失败，请检查存储空间。'
  })
}
async function jump(target: string, searchHit = false, remember = true) {
  if (remember && location.value) beforeJump.value = location.value.start.cfi
  if (foundCfi) rendition?.annotations.remove(foundCfi, 'underline')
  foundCfi = searchHit ? target : ''
  if (searchHit)
    rendition?.annotations.underline(target, {}, undefined, 'readbox-search', {
      stroke: '#b98125',
      'stroke-width': '2',
    })
  dialog.value?.close()
  selection.value = undefined
  error.value = ''
  try {
    await rendition?.display(target)
  } catch {
    error.value = '此位置无法打开，请从目录选择其他章节。'
  }
}
function undoJump() {
  const previous = beforeJump.value
  beforeJump.value = ''
  void jump(previous, false, false)
}
async function turn(next: boolean) {
  if (loading.value || dialog.value?.open || !rendition) return
  selection.value = undefined
  pendingTurns.value++
  try {
    await (next ? rendition.next() : rendition.prev())
    // epub.js reports the new CFI on the animation frame after next/prev resolves.
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  } catch {
    error.value = '翻页失败，请从目录重新定位。'
  } finally {
    pendingTurns.value--
  }
}
function turnAtDesktopEdge(clientX: number) {
  if (!desktopPages || !viewport.value) return false
  const { left, right, width } = viewport.value.getBoundingClientRect()
  const edgeWidth = width * 0.22
  const next = clientX >= right - edgeWidth
  if (!next && clientX > left + edgeWidth) return false
  if (location.value && !(next ? location.value.atEnd : location.value.atStart)) turn(next)
  return true
}
function keys(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    dialog.value?.open ||
    (event.target as HTMLElement)?.closest?.('input,textarea,select,.reader-sidebar')
  )
    return
  if (event.ctrlKey || event.metaKey) {
    if (event.key.toLowerCase() === 'f') {
      event.preventDefault()
      showPanel('书内搜索')
    }
    return
  }
  if (event.altKey || event.shiftKey) return
  if (event.key === 'Escape') {
    if (!dismissTool()) emit('close')
    return
  }
  if (['ArrowRight', 'PageDown', 'ArrowLeft', 'PageUp'].includes(event.key)) {
    event.preventDefault()
    turn(event.key === 'ArrowRight' || event.key === 'PageDown')
  }
}
async function followLink(anchor: Element, source: Contents) {
  const section = sections[source.sectionIndex]
  const target = resolveLink(section.href, anchor.getAttribute('href') || '')
  if (!target || !book?.spine.get(target)) {
    status.value = '该链接指向书外或缺失的章节。'
    return
  }
  const [href, fragment] = target.split('#')
  if (
    fragment &&
    (anchor.matches('.duokan-footnote,[role="doc-noteref"]') ||
      anchor.getAttribute('epub:type')?.split(/\s+/).includes('noteref'))
  ) {
    const doc =
      href === section.href ? source.document : ((await book.load(book.spine.get(target).url)) as Document)
    const text = doc.getElementById(decodeURIComponent(fragment))?.textContent?.trim()
    if (text && !disposed) {
      footnote.value = text
      lastAnchor = anchor
      showPanel('脚注')
      return
    }
  }
  await jump(target)
}
function bindContent(content: Contents) {
  applyStyle(content)
  const doc = content.document
  doc.defaultView?.frameElement?.setAttribute('title', labelFor(content.sectionIndex))
  doc.addEventListener('keydown', keys)
  let touchX = 0,
    touchY = 0,
    swipeAt = 0
  doc.addEventListener(
    'touchstart',
    (e) => {
      touchX = e.touches[0].clientX
      touchY = e.touches[0].clientY
    },
    { passive: true },
  )
  doc.addEventListener(
    'touchend',
    (e) => {
      const dx = e.changedTouches[0].clientX - touchX
      if (
        flow.value === 'paginated' &&
        !doc.getSelection()?.toString() &&
        Math.abs(dx) > 55 &&
        Math.abs(dx) > Math.abs(e.changedTouches[0].clientY - touchY) * 1.6
      ) {
        swipeAt = Date.now()
        turn(dx < 0)
      }
    },
    { passive: true },
  )
  doc.addEventListener(
    'click',
    (event) => {
      const anchor = (event.target as Element).closest?.('a')
      if (anchor) {
        event.preventDefault()
        event.stopImmediatePropagation()
        void followLink(anchor, content).catch(() => {
          status.value = '此链接无法打开。'
        })
        return
      }
      if (doc.getSelection()?.toString() || Date.now() - swipeAt < 400) return
      selection.value = undefined
      if (desktopPages) {
        if ((event.target as Element).closest?.('button, input, select, textarea, [contenteditable="true"]')) return
        // A paginated chapter's iframe can extend several pages beyond the visible viewport.
        const frame = content.window.frameElement
        if (frame && turnAtDesktopEdge(frame.getBoundingClientRect().left + event.clientX)) return
      } else if (window.matchMedia('(pointer: coarse)').matches && flow.value === 'paginated') {
        const x = event.clientX / content.window.innerWidth
        if (x < 0.22 || x > 0.78) {
          turn(x > 0.78)
          return
        }
      }
      focus.value = !focus.value
    },
    true,
  )
}
function highlight(mark: Mark) {
  rendition?.annotations.highlight(mark.cfi, {}, () => {
    const versions = siblings(mark)
    if (versions.length > 1) showPanel('书摘')
    else if (versions[0]) edit(versions[0])
  }, 'readbox-highlight', {
    fill: '#d6aa42',
    'fill-opacity': '0.45',
  })
}
function edit(mark: Mark) {
  editBase.value = [mark]
  selection.value = { cfi: mark.cfi, quote: mark.quote, chapter: mark.chapter }
  note.value = mark.note
  showPanel('写笔记')
}
function receiveMarks(event: Event) {
  const { id, marks: next } = (event as CustomEvent<MarkChange>).detail
  if (id !== props.record.id || disposed) return
  const previous = new Set(marks.value.filter(m => m.kind === 'highlight').map(m => m.cfi))
  const current = new Map(next.filter(m => m.kind === 'highlight').map(m => [m.cfi, m]))
  for (const cfi of previous) if (!current.has(cfi)) rendition?.annotations.remove(cfi, 'highlight')
  marks.value = next
  for (const [cfi, mark] of current) if (!previous.has(cfi)) highlight(mark)
}
async function saveMark(seen: Mark[], replacement?: Mark) {
  if (savingMark.value) return
  savingMark.value = true
  try {
    await changeMarks(props.record.id, seen, replacement)
    scheduleUpload(disposed ? 'leave' : 'interval')
    if (disposed) return
    status.value = replacement ? '已保存' : '已移除'
    selection.value = undefined
    if (panel.value === '写笔记') dialog.value?.close()
  } catch {
    status.value = '保存失败，请检查本机存储空间。'
  } finally {
    savingMark.value = false
  }
}
function bookmark() {
  if (!location.value) return
  const mark: Mark = { kind: 'bookmark', cfi: location.value.start.cfi, chapter: chapter.value, quote: '', note: '' }
  void saveMark(siblings(mark), bookmarked.value ? undefined : mark)
}
function saveHighlight(withNote: boolean) {
  if (!selection.value) return
  void saveMark(editBase.value, {
    kind: 'highlight',
    ...selection.value,
    note: withNote ? note.value : editBase.value[0]?.note || '',
  })
}
async function search() {
  const run = ++searchRun
  const term = query.value.trim()
  results.value = []
  searchState.value = ''
  if (!term || !book) return
  let skipped = 0
  for (const section of sections) {
    if (disposed || run !== searchRun) return
    searchState.value = '正在搜索 ' + (section.index + 1) + ' / ' + sections.length
    try {
      const matches = await searchChapter(
        book,
        section,
        term,
        200 - results.value.length,
        labelFor(section.index),
      )
      if (disposed || run !== searchRun) return
      results.value.push(...matches)
    } catch {
      skipped++
    }
    if (results.value.length >= 200) break
  }
  if (run === searchRun)
    searchState.value =
      (results.value.length === 200 ? '显示前 200 条结果' : '找到 ' + results.value.length + ' 处') +
      (skipped ? '，部分章节无法读取' : '')
}
const exportText = computed(
  () =>
    '# ' +
    props.record.title +
    '\n\n' +
    marks.value
      .map(
        (m) =>
          '## ' +
          m.chapter +
          '\n\n' +
          (m.kind === 'bookmark' ? '书签' : '> ' + m.quote + (m.note ? '\n\n' + m.note : '')),
      )
      .join('\n\n'),
)
function downloadNotes() {
  const url = URL.createObjectURL(new Blob([exportText.value], { type: 'text/markdown;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = props.record.title + '-书摘.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
async function copyNotes() {
  try {
    await navigator.clipboard.writeText(exportText.value)
    status.value = '书摘已复制'
    dialog.value?.close()
  } catch {
    showPanel('导出书摘')
  }
}
onMounted(async () => {
  wide.addEventListener('change', onWidthChange)
  try {
    const tab = localStorage.getItem('readbox-sidebar')
    if (tab === '目录' || tab === '书摘') { pinned.value = true; dockTab.value = tab }
  } catch { /* Docking is optional. */ }
  markChanges.addEventListener('change', receiveMarks)
  appearance.addEventListener('change', updateAppearance)
  window.addEventListener('keydown', keys)
  refreshVoices()
  synth?.addEventListener('voiceschanged', refreshVoices)
  try {
    const initial = await versionedBook(props.record.id)
    if (disposed) return
    marks.value = initial?.marks ?? []
    const opened = await openBook(await (await readFile(props.record.id)).arrayBuffer())
    if (disposed) {
      closeBook(opened)
      return
    }
    book = opened
    sections = spineOf(book)
    toc.value = contentsOf(book, sections)
    rendition = book.renderTo(viewport.value!, {
      width: '100%',
      height: '100%',
      flow: flow.value,
      spread: spread.value,
      minSpreadWidth,
      allowScriptedContent: false,
      ...(window.location.protocol === 'moz-extension:' ? { view: ExtensionChapterView } : {}),
    })
    rendition.hooks.content.register(bindContent)
    rendition.on('layout', (layout: { divisor: number }) => {
      spreadVisible.value = layout.divisor === 2
    })
    rendition.on('relocated', relocated)
    rendition.on('displayerror', (cause: unknown) => {
      console.warn('无法载入 EPUB 章节', cause)
      loading.value = false
      error.value = '本章无法载入，请从目录打开其他章节。'
    })
    rendition.on('selected', (cfi: string, contents: Contents) => {
      const quote = contents.window.getSelection()?.toString().trim()
      if (quote) {
        editBase.value = marks.value.filter(m => m.kind === 'highlight' && m.cfi === cfi).slice(0, 1)
        selection.value = { cfi, quote, chapter: labelFor(contents.sectionIndex) }
        note.value = editBase.value[0]?.note || ''
        focus.value = false
      }
    })
    new Map(marks.value.filter(m => m.kind === 'highlight').map(m => [m.cfi, m])).forEach(highlight)
    void openingMarks(props.record.id).catch(cause => { if (!disposed) status.value = syncError(cause) })
    const localCfi = props.record.cfi
    let syncedCfi: string | undefined
    try {
      const position = props.targetCfi ? null : await openingPosition(props.record.id, props.record.pendingPosition)
      syncedCfi = position?.cfi
      positionTime = position?.updated || 0
    } catch (cause) {
      status.value = syncError(cause)
    }
    // Try saved positions before letting epub.js display the first page.
    const targets = new Set([props.targetCfi, syncedCfi, localCfi].filter((cfi): cfi is string => !!cfi))
    let restored = false
    for (const cfi of targets) {
      if (disposed) return
      try {
        if (book.spine.get(cfi)) {
          await rendition.display(cfi)
          restored = true
          break
        }
      } catch {
        // A stale CFI may fail to parse or display.
      }
      status.value = cfi === props.targetCfi ? '书摘位置无法定位。' : cfi === localCfi ? '本地阅读位置无法定位。' : '云端阅读位置无法定位。'
    }
    if (disposed) return
    if (!restored) await rendition.display()
    if (!disposed) {
      backButton.value?.focus({ preventScroll: true })
      const area = viewport.value!
      let width = area.clientWidth, height = area.clientHeight
      observer = new ResizeObserver(() => {
        if (!area.clientWidth || !area.clientHeight || (width === area.clientWidth && height === area.clientHeight)) return
        width = area.clientWidth
        height = area.clientHeight
        rendition?.resize(width, height)
      })
      observer.observe(area)
    }
  } catch {
    error.value = '无法打开这本书，请返回书架后重试。'
  } finally {
    loading.value = false
  }
})
onBeforeUnmount(() => {
  disposed = true
  wide.removeEventListener('change', onWidthChange)
  observer?.disconnect()
  markChanges.removeEventListener('change', receiveMarks)
  scheduleUpload('leave')
  searchRun++
  stopSpeaking()
  synth?.removeEventListener('voiceschanged', refreshVoices)
  appearance.removeEventListener('change', updateAppearance)
  window.removeEventListener('keydown', keys)
  if (book) closeBook(book)
})
</script>

<template>
  <main
    class="reader"
    @click.self="turnAtDesktopEdge($event.clientX)"
    :class="{ focused: focus, docked, night: theme === '夜读' }"
    :style="{ '--paper': colors[0], '--print': colors[1] }"
  >
    <header class="reader-bar">
      <button ref="backButton" class="quiet" :aria-label="'返回' + returnTo" @click="emit('close')">
        <ArrowLeft />{{ returnTo }}
      </button>
      <button v-if="beforeJump" class="quiet return-position" @click="undoJump">返回跳转前</button>
      <div class="reader-title"><MarqueeTitle :text="record.title" /><small>{{ record.author }}</small></div>
      <button v-if="desktopPages && wideWindow" class="icon" :aria-pressed="pinned" :aria-label="pinned ? '收起常驻侧栏' : '固定侧栏'" :title="pinned ? '收起常驻侧栏' : '固定侧栏'" @click="pinSidebar"><PanelRight /></button>
      <button class="icon" title="阅读时长" aria-label="阅读时长" @click="showPanel('阅读时长')"><Clock3 /></button>
      <button class="icon" title="专注阅读" aria-label="专注阅读" @click="focus = true"><Maximize /></button>
    </header>
    <div
      class="reading-area"
      :class="{ spread: spreadVisible }"
      :style="{ maxWidth: maxReadingWidth + 'px' }"
      @click="turnAtDesktopEdge($event.clientX)"
    >
      <i v-if="location" class="reading-progress" aria-hidden="true" :style="{ width: percent + '%' }"></i>
      <div ref="viewport" class="viewport"></div>
      <p v-if="loading" role="status" class="reader-message">正在排版…</p>
    </div>
    <div v-if="error || status" class="reader-status" role="status">
      {{ error || status }}
      <button class="icon" aria-label="关闭提示" @click="clearStatus">
        <X />
      </button>
    </div>
    <button v-if="focus" class="focus-exit" @click="focus = false">退出专注</button>
    <div v-if="selection && !panel" class="selection-tools">
      <button @click="saveHighlight(false)">
        <Highlighter />
        划线
      </button>
      <button @click="showPanel('写笔记')">
        <NotebookPen />
        写笔记
      </button>
      <button class="icon" aria-label="取消选择" @click="selection = undefined"><X /></button>
    </div>
    <footer class="reader-footer">
      <div class="page-info">
        <button
          v-if="!desktopPages"
          class="icon"
          title="上一页"
          aria-label="上一页"
          :disabled="!location || location.atStart"
          @click="turn(false)"
        >
          <ChevronLeft />
        </button>
        <span class="chapter-readout">
          <b>{{ chapter }}</b>
          <small v-if="location">
            {{ visiblePages }} / {{ location.start.displayed.total }} · {{ percent }}%
          </small>
        </span>
        <button v-if="!desktopPages" class="icon" title="下一页" aria-label="下一页" :disabled="!location || location.atEnd" @click="turn(true)">
          <ChevronRight />
        </button>
      </div>
      <nav class="reader-tools" aria-label="阅读工具">
        <button v-for="tool in toolbarTools" :key="tool.name" @click="showPanel(tool.name)">
          <component :is="tool.icon" />
          {{ tool.name }}
        </button>
        <button :disabled="!location || pendingTurns > 0 || savingMark" :aria-pressed="bookmarked" @click="bookmark">
          <Bookmark />
          {{ bookmarked ? '已加书签' : '加书签' }}
        </button>
      </nav>
    </footer>
    <aside v-show="docked" class="reader-sidebar" aria-label="常驻侧栏">
      <div class="dock-tabs" role="group" aria-label="侧栏内容">
        <button v-for="tab in ['目录','书摘']" :key="tab" :aria-pressed="dockTab === tab" @click="showPanel(tab)">{{ tab }}</button>
      </div>
      <div ref="sidebarBody" class="reader-sidebar-body"></div>
    </aside>
    <dialog ref="dialog" class="reader-dialog" :aria-label="panel" @close="afterDialog">
      <header class="panel-heading">
        <h2>{{ panel }}</h2>
        <button class="icon" aria-label="关闭面板" @click="dialog?.close()"><X /></button>
      </header>
      <dl v-if="panel === '阅读时长'" class="time-stats">
        <dt>本次阅读</dt><dd>{{ duration(elapsed) }}</dd>
        <dt>本书累计</dt><dd>{{ duration((record.readingMs || 0) + elapsed) }}</dd>
      </dl>
      <Teleport v-if="sidebarBody" :to="sidebarBody" :disabled="!docked">
        <div v-if="indexPanel === '目录'" ref="tocList" class="toc-list">
          <div v-for="t in visibleToc" :key="t.index" class="toc-row"
            :style="{ paddingInlineStart: Math.min(t.depth, 6) * 0.8 + 'rem' }">
            <button v-if="t.hasChildren" class="toc-group" :aria-expanded="!folded.has(t.index)"
              @click="toggleVolume(t.index)">
              <ChevronRight />{{ t.label }}
            </button>
            <button v-if="t.href" :class="t.hasChildren ? 'icon toc-jump' : 'toc-chapter'"
              :aria-label="t.hasChildren ? '跳转到' + t.label : undefined"
              :aria-current="currentToc === t.index ? 'location' : undefined"
              @click="jump(t.href)">
              <BookOpen v-if="t.hasChildren" /><template v-else>{{ t.label }}</template>
            </button>
          </div>
        </div>
      </Teleport>
      <template v-if="panel === '书内搜索'">
        <form class="search-form" @submit.prevent="search">
          <input
            v-model="query"
            type="search"
            placeholder="搜索全书正文"
            aria-label="搜索全书正文"
            @input="resetSearch"
          />
          <button class="primary">搜索</button>
        </form>
        <p role="status">{{ searchState }}</p>
        <div class="entries">
          <button v-for="r in results" :key="r.cfi" @click="jump(r.cfi, true)">
            <small>{{ r.chapter }}</small>
            {{ r.excerpt }}
          </button>
        </div>
      </template>
      <Teleport v-if="sidebarBody" :to="sidebarBody" :disabled="!docked">
        <template v-if="indexPanel === '书摘'">
          <p v-if="!marks.length">还没有书摘。选中正文即可划线或写笔记，也可以在阅读工具栏添加书签。</p>
          <template v-else>
            <input v-model="markQuery" class="mark-search" type="search" aria-label="搜索本书书摘" placeholder="搜索摘录、笔记或章节" />
            <div class="mark-filters" role="group" aria-label="书摘类型">
              <button v-for="kind in markKinds" :key="kind" :aria-pressed="markKind === kind" @click="markKind = kind">{{ kind }}</button>
            </div>
            <p v-if="!visibleMarks.length" role="status">没有符合条件的书摘。<button @click="markQuery = ''; markKind = '全部'">清除筛选</button></p>
          </template>
          <article v-for="m in visibleMarks" :key="m.revision" class="mark">
            <small>{{ m.kind === 'bookmark' ? '书签' : '划线' }} · {{ m.chapter }}</small>
            <small v-if="(variants.get(m.kind + m.cfi) || 0) > 1">此处有多个版本</small>
            <p v-if="m.quote">{{ m.quote }}</p>
            <p v-if="m.note">{{ m.note }}</p>
            <button @click="jump(m.cfi)">回到原文</button>
            <button v-if="m.kind === 'highlight'" @click="edit(m)">编辑笔记</button>
            <button v-if="(variants.get(m.kind + m.cfi) || 0) > 1" @click="saveMark(siblings(m), m)">采用此版</button>
            <button @click="saveMark([m])">移除</button>
          </article>
          <button v-if="marks.length" @click="android ? copyNotes() : downloadNotes()">
            {{ android ? '复制全部书摘 Markdown' : '导出全部书摘 Markdown' }}
          </button>
        </template>
      </Teleport>
      <template v-if="panel === '导出书摘'">
        <label>
          长按可复制全部书摘
          <textarea
            readonly
            :value="exportText"
            @focus="($event.target as HTMLTextAreaElement).select()"
          ></textarea>
        </label>
      </template>
      <template v-if="panel === '写笔记'">
        <blockquote>{{ selection?.quote }}</blockquote>
        <label>
          我的笔记
          <textarea v-model="note" rows="4" placeholder="记下此刻的想法"></textarea>
        </label>
        <button class="primary" @click="saveHighlight(true)">保存笔记</button>
      </template>
      <p v-if="panel === '脚注'" class="footnote">{{ footnote }}</p>
      <div v-if="panel === '阅读设置'" class="preferences">
        <fieldset class="paper-choices">
          <legend>纸张</legend>
          <div class="paper-options">
            <button
              v-for="name in ['跟随系统', ...Object.keys(palettes)]"
              :key="name"
              :aria-pressed="prefs.theme === name"
              @click="prefs.theme = String(name)"
            >
              <span class="paper-swatch" aria-hidden="true" :style="{ background: palettes[name]?.[0] }"></span>
              {{ name }}
            </button>
          </div>
        </fieldset>
        <fieldset class="setting-list">
          <legend>文字排版</legend>
          <label class="setting-row size-row">
            字号
            <span>
              <input v-model.number="prefs.size" aria-label="字号" type="range" min="75" max="180" step="5" />
              <output>{{ prefs.size }}%</output>
            </span>
          </label>
          <label class="setting-row">
            字体
            <span class="value-picker">
              <select v-model="prefs.font" aria-label="字体">
                <option>书籍原样</option>
                <option>宋体</option>
                <option>黑体</option>
              </select>
            </span>
          </label>
          <label class="setting-row">
            版心宽度
            <span class="value-picker">
              <select v-model="prefs.width" aria-label="版心宽度">
                <option>窄幅</option>
                <option>标准</option>
                <option>宽幅</option>
              </select>
            </span>
          </label>
          <label class="setting-row">
            行距
            <span class="value-picker">
              <select v-model="prefs.spacing" aria-label="行距">
                <option>原书</option>
                <option>紧凑</option>
                <option>舒展</option>
              </select>
            </span>
          </label>
        </fieldset>
        <fieldset class="setting-list">
          <legend>翻页</legend>
          <label class="setting-row">
            阅读方式
            <span class="value-picker">
              <select v-model="prefs.flow" aria-label="阅读方式">
                <option value="paginated">{{ desktopPages ? '单栏分页' : '左右分页' }}</option>
                <option v-if="desktopPages" value="two-page">双栏分页</option>
                <option value="scrolled-doc">章节内滚动</option>
              </select>
            </span>
          </label>
        </fieldset>
        <small v-if="twoPage && !spreadVisible && location">正文可用宽度达到 {{ minSpreadWidth }} 像素时显示双栏。</small>
        <details><summary>WebDAV 进度同步</summary><SyncSettings /></details>
        <button :disabled="!voices.length" @click="readAloud">
          <Volume2 />
          {{ speak ? '停止朗读' : voices.length ? '从这里朗读本章' : '系统暂无离线语音' }}
        </button>
      </div>
    </dialog>
  </main>
</template>
