<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
  ArrowLeft,
  Bookmark,
  ChevronRight,
  Clock3,
  List,
  Search,
  NotebookPen,
  Settings2,
  X,
  EyeOff, PanelRight, Volume2, ChevronLeft, ChevronDown, HelpCircle, ZoomIn, ZoomOut, RotateCcw, ExternalLink,
} from '@lucide/vue'
import type { Book, Contents, Location, Rendition } from 'epubjs'
import type Section from 'epubjs/types/section'
import { davConfig, openingMarks, openingPosition, queuePosition, scheduleUpload, syncError,
  syncing, syncMessage, syncNow, syncSummary, useCloudPosition } from '../reader/sync'
import type { Position } from '../../desktop/webdav.mjs'
import { scrollScreen, seekScreen, useBookSearch, useOutline } from '../reader/navigation'
import '../reader-workspace.css'
import { useNotebook } from '../reader/notebook'
import { useSpeech } from '../reader/speech'
import BookNotes from './BookNotes.vue'
import NoteEditor from './NoteEditor.vue'
import SpeechControls from './SpeechControls.vue'
import { markChanges, versionedBook } from '../reader/marks'
import { duration, useReadingTime } from '../reader/reading-time'
import SyncSettings from './SyncSettings.vue'
import ReadingPreferences from './ReadingPreferences.vue'
import { defaults, horizontalMargin, readPreferences, textStyles } from '../reader/preferences'
import MarqueeTitle from './MarqueeTitle.vue'
import { ExtensionChapterView } from '../reader/extension-view'
import {
  closeBook,
  openBook,
  resolveLink,
  spineOf,
} from '../reader/epub'
import { readFile, updateBook, type Mark, type ShelfBook } from '../reader/library'

const props = defineProps<{ record: ShelfBook; returnTo: string; targetCfi?: string }>()
const emit = defineEmits<{ close: []; repair: [] }>()
const syncSettings = ref<InstanceType<typeof SyncSettings>>()
const viewport = ref<HTMLElement>()
const backButton = ref<HTMLButtonElement>()
const dialog = ref<HTMLDialogElement>()
const panel = ref('')
const loading = ref(true)
const pendingTurns = ref(0)
const error = ref('')
const status = ref('')
const { elapsed, start: startTimer, pause: pauseTimer, resume: resumeTimer } = useReadingTime(props.record.id, () => {
  problems.value.time = '阅读时长尚未保存，请检查设备空间。'
})
const manualPause = ref(false)
const paused = computed(() => manualPause.value || ['阅读设置','WebDAV 进度同步','操作说明'].includes(panel.value) || !!error.value)
watch(paused, value => value ? pauseTimer() : resumeTimer())
const problems = ref<Record<string, string>>({})
const phase = ref('正在打开本机文件…')
const checkingCloud = ref(false)
// Preserve the identity that binds the offer to the account that supplied it.
const remoteOffer = shallowRef<Position>()
const missingFile = ref(false)
const ready = ref(false)
const jumping = ref(false)
const helpShown = ref(false)
const controls = ref<'auto'|'reverse'|'off'>('auto')
const rightToLeft = ref(false)
const reversed = computed(() => controls.value === 'reverse' ? !rightToLeft.value : rightToLeft.value)
const userTurnGuide = computed(() => {
  if (controls.value === 'off') return '轻点正文打开工具'
  return '轻点中央打开工具，点' + (reversed.value ? '左侧' : '右侧') + (flow.value === 'paginated' ? '翻页' : '下移一屏')
})
let dismissCloudCheck: (() => void) | undefined
let statusTimer = 0
let helpTimer = 0
function hideGuide() {
  helpShown.value = false
  window.clearTimeout(helpTimer)
}
function offerGuide() {
  try {
    if (localStorage.getItem('readbox-guide') || !focus.value || preview.value) return
    localStorage.setItem('readbox-guide', '1')
  } catch { return }
  helpShown.value = true
  helpTimer = window.setTimeout(hideGuide, 7000)
}
watch(status, value => {
  window.clearTimeout(statusTimer)
  if (value) statusTimer = window.setTimeout(() => { status.value = '' }, 4000)
})
watch(panel, hideGuide)
watch(controls, value => {
  try { localStorage.setItem('readbox-turn-areas', value) } catch { problems.value.controls = '触区选择仅本次有效。' }
})
let firstLocation = true
let positionTime = 0
const focus = ref(true)
const previewHidden = ref(false)
watch(focus, focused => {
  // A lookup opened from the library needs an immediate way back. Once the
  // reader asks to hide the tools, the preview actions must also clear the text.
  previewHidden.value = focused
  hideGuide()
})
const drawerOffset = ref<number>()
let drag: { id: number; startY: number; y: number; time: number; velocity: number } | undefined
let movedHandle = false

function startDrawerDrag(event: PointerEvent) {
  if (drag || !event.isPrimary || event.button !== 0) return
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, startY: event.clientY, y: event.clientY, time: event.timeStamp, velocity: 0 }
  movedHandle = false
}
function moveDrawer(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  const dy = event.clientY - drag.startY
  movedHandle ||= Math.abs(dy) > 4
  drag.velocity = (event.clientY - drag.y) / Math.max(1, event.timeStamp - drag.time)
  drag.y = event.clientY
  drag.time = event.timeStamp
  drawerOffset.value = dy < 0 ? -Math.min(10, Math.abs(dy) * 0.18) : dy
}
function endDrawerDrag(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  const footer = (event.currentTarget as HTMLElement).closest('footer')!
  const velocity = event.timeStamp - drag.time < 100 ? drag.velocity : 0
  if (event.type === 'pointerup' && movedHandle && (drawerOffset.value ?? 0) + velocity * 110 > footer.offsetHeight / 2)
    focus.value = true
  drag = undefined
  drawerOffset.value = undefined
}
const location = ref<Location>()
const spreadVisible = ref(false)
const chapter = ref('')
const percent = ref(0)
interface Place { cfi: string; chapter: string; preview: boolean }
const historyStack = ref<Place[]>([])
const beforeJump = computed(() => historyStack.value.at(-1))
const preview = ref(!!props.targetCfi)
const resumePoint = ref<Place>({ cfi: props.record.cfi, chapter: props.record.chapter, preview: false })
const pageInput = ref(1)
const tocList = ref<HTMLElement>()
const { toc, currentToc, tocQuery, visibleToc, folded, foldAll, openPath, fallback, toggleVolume, tocAt, labelFor, initialize } = useOutline(() => book)
const { state: find, run: runSearch, stop: stopSearch, reset: resetSearch } = useBookSearch(() => book, () => sections, labelFor, clearUnderline)
const searchBox = ref<HTMLInputElement>()
const searchList = ref<HTMLElement>()
const result = computed(() => find.results[find.active])
let foundCfi = ''
let retryTarget = ''
let reflowing = false
let reflowTimer = 0
function freezeProgress() {
  reflowing = true
  clearTimeout(reflowTimer)
  reflowTimer = window.setTimeout(() => { reflowing = false }, 550)
}
function beginInput() {
  reflowing = false
  hideGuide()
}
const marks = ref<Mark[]>([])
const selection = ref<Pick<Mark, 'cfi' | 'quote' | 'chapter'>>()
const footnote = ref('')
const footnoteTarget = ref('')
const footnoteLabel = ref('')
const notePlacement = ref<Record<string, string>>({})
const tableRows = ref<{ text: string; columnSpan: number; rowSpan: number; heading: boolean }[][]>([])
const tableTitle = ref('')
const externalUrl = ref('')
const imageUrl = ref('')
const imageAlt = ref('')
const imageZoom = ref(1)
const dockTabs = ['目录', '书内搜索', '书摘']
let book: Book | undefined
let rendition: Rendition | undefined
let sections: Section[] = []
let disposed = false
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
  if (tocQuery.value) return
  openPath()
  await nextTick()
  tocList.value?.querySelector('[aria-current="location"]')?.scrollIntoView({ block: 'center', behavior: 'instant' })
}
watch([indexPanel, docked, currentToc], revealChapter, { flush: 'post' })
let observer: ResizeObserver | undefined
watch(docked, open => {
  if (open && dialog.value?.open && dockTabs.includes(panel.value)) {
    dockTab.value = panel.value
    dialog.value.close()
    void nextTick(() => sidebarBody.value?.parentElement?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus())
  } else if (!open && sidebarBody.value?.parentElement?.contains(document.activeElement)) {
    void nextTick(() => backButton.value?.focus())
  }
})
function pinSidebar() {
  if (dockTabs.includes(panel.value)) dockTab.value = panel.value
  pinned.value = !pinned.value
  dialog.value?.close()
  try { localStorage.setItem('readbox-sidebar', pinned.value ? dockTab.value : '') }
  catch { status.value = '侧栏偏好未能保存。' }
}

const prefs = ref(readPreferences(desktopPages))
const pageWidth = ref(0)
const pageHeight = ref(0)
const preferenceError = ref(false)
const inspectingPage = ref(false)
let inspectTrigger: HTMLElement | undefined
let preferenceScroll = 0
function inspectPage() {
  if (!inspectingPage.value) {
    preferenceScroll = dialog.value?.scrollTop ?? 0
    inspectTrigger = document.activeElement as HTMLElement
  }
  inspectingPage.value = !inspectingPage.value
  void nextTick(() => {
    if (inspectingPage.value) dialog.value?.querySelector<HTMLButtonElement>('.return-to-settings')?.focus()
    else {
      dialog.value?.scrollTo(0, preferenceScroll)
      inspectTrigger?.focus({ preventScroll: true })
    }
  })
}
function manageSync() {
  preferenceScroll = dialog.value?.scrollTop ?? 0
  showPanel('WebDAV 进度同步')
}
function returnToPreferences() {
  if (syncSettings.value?.canClose() === false) return
  panel.value = '阅读设置'
  void nextTick(() => {
    dialog.value?.scrollTo(0, preferenceScroll)
    dialog.value?.querySelector<HTMLButtonElement>('.manage-sync')?.focus({ preventScroll: true })
  })
}
const pagePadding = computed(() => {
  const horizontal = horizontalMargin(prefs.value.margin)
  const { top, bottom, left, right } = desktopPages
    ? { ...defaults.pageMargins, left: horizontal, right: horizontal }
    : prefs.value.pageMargins
  return {
    '--page-top': top + 'px', '--page-bottom': bottom + 'px',
    '--page-left': left + 'px', '--page-right': right + 'px',
  }
})
const excerpt = ref<string[]>([])
const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
const reducedMotion = ref(motion.matches)
let pageAnimation: Animation | undefined
function updateMotion() {
  reducedMotion.value = motion.matches
  if (motion.matches) pageAnimation?.cancel()
}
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
const nb = useNotebook({ record: props.record, location, selection, marks, chapter, panel, status,
  getRendition: () => rendition, show: showPanel, close: closePanel, clear: cancelSelection, disposed: () => disposed })
const { bookmark, receiveMarks, highlight } = nb
const bookmarked = computed(() => nb.pageBookmarks.length > 0)
const selectionPoint = ref<{ left: string; top: string }>()
const player = useSpeech(location, () => rendition, () => book?.packaging.metadata.language || 'zh', status, closePanel)
const stopSpeaking = player.stop
const tools = [
  { name: '目录', icon: List },
  { name: '书内搜索', icon: Search },
  { name: '书摘', icon: NotebookPen },
  { name: '阅读设置', icon: Settings2 },
]
const toolbarTools = [...tools, { name: '朗读', icon: Volume2 }]
function clearStatus() {
  if (error.value) error.value = ''
  else status.value = ''
}
function cancelSelection() {
  selection.value = undefined
  for (const content of (rendition?.getContents() as Contents[] | undefined) || [])
    content.window.getSelection()?.removeAllRanges()
}
function clearUnderline() {
  if (foundCfi) rendition?.annotations.remove(foundCfi, 'underline')
  foundCfi = ''
}
function revealCurrent() {
  tocQuery.value = ''
  void revealChapter()
}
function focusSearch() {
  void nextTick(() => {
    const container = docked.value ? sidebarBody.value : dialog.value
    if (container) container.scrollTop = lastSearchScroll
    searchBox.value?.focus({ preventScroll: true })
    searchList.value?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  })
}
function openProgress() {
  pageInput.value = location.value?.start.displayed.page ?? 1
  showPanel('阅读进度')
}
let lastSearchScroll = 0
let lastNotebookScroll = 0
function rememberListPosition() {
  const host = docked.value ? sidebarBody.value : dialog.value
  if (!host) return
  if (indexPanel.value === '书内搜索') lastSearchScroll = host.scrollTop
  if (indexPanel.value === '书摘') lastNotebookScroll = host.scrollTop
}
watch(indexPanel, tab => {
  const host = docked.value ? sidebarBody.value : dialog.value
  if (!host) return
  if (tab === '书摘') host.scrollTop = lastNotebookScroll
  if (tab === '书内搜索') host.scrollTop = lastSearchScroll
}, { flush: 'post' })
let turnGeneration = 0
function cancelTurns() {
  turnGeneration++
  pageAnimation?.cancel()
}
function showPanel(name: string) {
  if (name === '书摘' && panel.value === '对比版本') cancelSelection()
  cancelTurns()
  hideGuide()
  rememberListPosition()
  focus.value = false
  if (name === '阅读设置') {
    const start = location.value?.start
    const content = (rendition?.getContents() as Contents[] | undefined)?.find(c => c.sectionIndex === start?.index)
    const node = start && content?.range(start.cfi)?.startContainer
    const first = node?.parentElement?.closest('p') ?? content?.document.querySelector('p')
    excerpt.value = [first, first?.nextElementSibling].map(el => el?.textContent?.trim().slice(0, 64) || '').filter(Boolean)
  }
  const index = dockTabs.includes(name)
  if (docked.value && index) {
    dialog.value?.close()
    if (name === '目录' && dockTab.value === name) void revealChapter()
    dockTab.value = name
    try { localStorage.setItem('readbox-sidebar', name) } catch { /* Keep the session preference. */ }
    if (name === '书内搜索') focusSearch()
    return
  }
  panel.value = name
  if (!dialog.value?.open) {
    if (window.location.protocol === 'moz-extension:' && window.location.hash !== '#tools') {
      history.pushState({ tools: true }, '', '#tools')
    }
    dialog.value?.showModal()
  }
  if (name === '书内搜索') focusSearch()
  else if (name === '写笔记')
    void nextTick(() => dialog.value?.querySelector('textarea')?.focus())
  else if (!index) void nextTick(() => dialog.value?.scrollTo(0, 0))
}
function closePanel() {
  if (inspectingPage.value) { inspectPage(); return }
  if (panel.value === '写笔记' && nb.saving) return
  if (syncSettings.value?.canClose() === false) {
    if (window.location.protocol === 'moz-extension:' && !window.location.hash)
      history.pushState({ tools: true }, '', '#tools')
    return
  }
  rememberListPosition()
  // close fires on a later task. Clear only this editor's range, before a
  // subsequent selection in the book can replace it.
  if (panel.value === '写笔记' || panel.value === '对比版本') cancelSelection()
  dialog.value?.close()
}
function revealTools() {
  hideGuide()
  focus.value = false
  void nextTick(() => backButton.value?.focus({ preventScroll: true }))
}
function dismissTool() {
  if (dialog.value?.open) {
    closePanel()
    return true
  }
  if (selection.value) {
    cancelSelection()
    return true
  }
  if (focus.value) {
    revealTools()
    return true
  }
  return false
}
defineExpose({ dismissTool })
function onReaderBack(event: Event) {
  if (!selection.value && !dialog.value?.open) return
  event.preventDefault()
  dismissTool()
}
function afterDialog() {
  if (dialog.value?.open) return
  if (['脚注', '书外链接', '查看插图', '查看表格'].includes(panel.value)) {
    (lastAnchor as HTMLElement | null)?.focus?.({ preventScroll: true })
    lastAnchor = null
  }
  tableRows.value = []
  notePlacement.value = {}
  panel.value = ''
  if (window.location.hash === '#tools') history.back()
}
const bookStyles = computed(() => textStyles(prefs.value))
function applyStyle(content: Contents) {
  const p = prefs.value
  const styles = bookStyles.value
  const rules = (style: Record<string, string>) => Object.entries(style).map(([k, v]) => k + ':' + v + ' !important').join(';')
  const night = theme.value === '夜读'
  const css =
    'html,body{touch-action:manipulation;background:' +
    colors.value[0] +
    ' !important;color:' +
    colors.value[1] +
    ' !important}' +
    (p.size !== 100 ? 'html{font-size:' + p.size + '% !important}' : '') +
    'body,p,li{' + rules(styles.flow) + '}p:not(figure *,blockquote *,aside *,table *,[class*="poem"] *){' + rules(styles.paragraph) + '}' +
    (night
      ? 'body :is(p,span,div,h1,h2,h3,h4,li,td,a){color:inherit !important;background-color:transparent !important}'
      : '') +
    'img,svg{max-width:100%} img{cursor:zoom-in} a img{cursor:pointer} table{max-width:100%;overflow-wrap:anywhere} a{text-decoration:underline}'
  void content.addStylesheetCss(css, 'readbox-preferences')
}
watch(prefs, value => {
  try {
    localStorage.setItem('reader-preferences', JSON.stringify(value))
    preferenceError.value = false
  } catch {
    preferenceError.value = true
    status.value = '排版偏好未能保存。'
  }
}, { deep: true })
watch(
  [theme, spread, flow, () => prefs.value.size, bookStyles],
  () => {
    if (rendition) {
      freezeProgress()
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
  { flush: 'post' },
)
function relocated(loc: Location) {
  if (disposed || !loc.start?.cfi) return
  if (location.value?.start.index !== loc.start.index) stopSpeaking()
  const first = firstLocation
  const moved = !first && location.value?.start.cfi !== loc.start.cfi
  if (first) {
    startTimer()
    offerGuide()
  }
  firstLocation = false
  location.value = loc
  const contents = (rendition?.getContents() as Contents[] | undefined)?.find(c => c.sectionIndex === loc.start.index)
  currentToc.value = tocAt(loc.start.index, contents?.range(loc.start.cfi))
  chapter.value = toc.value[currentToc.value]?.label || labelFor(loc.start.index)
  const { page, total } = loc.start.displayed
  percent.value = loc.atEnd
    ? 100
    : Math.min(99, Math.floor((100 * (loc.start.index + (page - 1) / Math.max(total, 1))) / sections.length))
  // Indexing, searching, inspecting annotations and reflow never advance the saved reading cursor.
  if (!preview.value && (first || (moved && !reflowing))) savePosition(moved)
}
function savePosition(upload = true) {
  if (!location.value || preview.value) return
  const patch = { cfi: location.value.start.cfi, chapter: chapter.value, progress: percent.value, lastRead: Date.now() }
  void updateBook(props.record.id, b => {
    if (b.trashedAt) return
    if ((b.finished === undefined && b.progress === 100) || (b.progress !== 100 && patch.progress === 100)) b.finished = true
    Object.assign(b, patch)
    if (upload) {
      positionTime = Math.max(Date.now(), positionTime + 1, (b.pendingPosition?.updated || 0) + 1)
      queuePosition(b, {
        id: b.id, cfi: patch.cfi, chapter: patch.chapter, progress: patch.progress,
        updated: positionTime,
      })
    }
  }).then(() => {
    delete problems.value.position
    if (upload) scheduleUpload(disposed ? 'leave' : 'interval')
  }).catch(() => {
    problems.value.position = '阅读位置保存失败，请检查存储空间。'
  })
}
function currentPlace(): Place | undefined {
  if (!location.value) return
  return { cfi: location.value.start.cfi, chapter: chapter.value, preview: preview.value }
}
function remember(place: Place) {
  if (beforeJump.value?.cfi === place.cfi) return
  historyStack.value = [...historyStack.value.slice(-31), place]
}
// epub.js may emit displayerror without rejecting its pending display Promise.
function displayTarget(target?: string) {
  const engine = rendition!
  let reject: (error: unknown) => void
  const failed = new Promise<never>((_, fail) => { reject = fail })
  const errorListener = (cause: unknown) => reject(cause)
  engine.on('displayerror', errorListener)
  return Promise.race([engine.display(target), failed]).finally(() => engine.off('displayerror', errorListener))
}
async function jump(target: string, mode: 'read'|'preview'|'search'|'back' = 'read', restorePreview = false) {
  if (!rendition || !target || jumping.value) return false
  cancelTurns()
  hideGuide()
  const previous = currentPlace()
  const inspecting = mode === 'preview' || mode === 'search'
  const wasPreview = preview.value
  if (inspecting && !wasPreview && previous) resumePoint.value = previous
  preview.value = mode === 'back' ? restorePreview : inspecting || wasPreview
  if (wasPreview && !preview.value) freezeProgress()
  else reflowing = false
  jumping.value = true
  clearUnderline()
  if (mode !== 'search') find.active = -1
  cancelSelection()
  closePanel()
  retryTarget = target
  error.value = ''
  try {
    await displayTarget(target)
    if (disposed) return false
    if (mode !== 'back' && previous && target !== previous.cfi) remember(previous)
    if (mode === 'search') {
      foundCfi = target
      rendition.annotations.underline(target, {}, undefined, 'readbox-search', {
        stroke: '#b98125', 'stroke-width': '2',
      })
    }
    retryTarget = ''
    await new Promise<void>(done => requestAnimationFrame(() => done()))
    viewport.value?.focus({ preventScroll: true })
    return true
  } catch {
    preview.value = wasPreview
    error.value = '此位置无法打开，请重新尝试或选择其他章节。'
    return false
  } finally {
    jumping.value = false
  }
}
async function undoJump() {
  const previous = beforeJump.value
  if (previous && await jump(previous.cfi, 'back', previous.preview)) historyStack.value.pop()
}
function commitPreview() {
  if (jumping.value || !location.value) return
  preview.value = false
  clearUnderline()
  find.active = -1
  historyStack.value = []
  savePosition()
  status.value = '已从这里接着读'
}
async function leavePreview() {
  const cfi = resumePoint.value.cfi || sections[0]?.href
  if (cfi && await jump(cfi, 'back')) historyStack.value = []
}
async function adoptRemote() {
  const remote = remoteOffer.value
  if (!remote || !book || jumping.value) return
  try {
    if (!book.spine.get(remote.cfi)) throw new Error('云端位置无法定位。')
    // Display first in preview mode. A stale target must never clear pending local progress.
    if (!await jump(remote.cfi, 'preview')) return
    await useCloudPosition(remote)
    if (disposed) return
    remoteOffer.value = undefined
    positionTime = remote.updated
    // display() may finish before epub.js emits relocated. The transaction above
    // has already saved the chosen CFI. Never requeue that relocation as a turn.
    freezeProgress()
    preview.value = false
  } catch (cause) {
    problems.value.sync = syncError(cause)
  }
}
function jumpToPage() {
  if (!viewport.value || !location.value || !rendition) return
  const page = Math.floor(Number(pageInput.value))
  if (!(page >= 1 && page <= location.value.start.displayed.total)) return
  const last = currentPlace()
  if (last && page !== location.value.start.displayed.page) remember(last)
  beginInput()
  closePanel()
  seekScreen(viewport.value, page, spreadVisible.value, flow.value === 'scrolled-doc', rightToLeft.value)
  void rendition.reportLocation()
}
function adjacent(direction: -1 | 1) {
  let i = currentToc.value + direction
  while (i >= 0 && i < toc.value.length) {
    if (toc.value[i].href) return toc.value[i]
    i += direction
  }
}
function retryChapter() {
  const target = retryTarget || location.value?.start.cfi || sections[0]?.href
  if (target) void jump(target)
}
function visitSearchHit(index: number) {
  const match = find.results[index]
  if (!match || jumping.value) return
  find.active = index
  void jump(match.cfi, 'search')
}
let turnQueue = Promise.resolve()
let direction: boolean | undefined
function turn(next: boolean) {
  if (loading.value || jumping.value || dialog.value?.open || !rendition) return
  beginInput()
  if (selection.value) cancelSelection()
  const reversing = direction !== next
  if (reversing) cancelTurns()
  direction = next
  pageAnimation?.cancel()
  if (!reversing && pendingTurns.value >= 3) return
  const generation = turnGeneration
  pendingTurns.value++
  turnQueue = turnQueue.then(async () => {
    if (disposed || !rendition || dialog.value?.open || generation !== turnGeneration) return
    if (flow.value === 'scrolled-doc' && viewport.value && scrollScreen(viewport.value, next)) {
      await rendition.reportLocation()
      return
    }
    if (next ? location.value?.atEnd : location.value?.atStart) {
      status.value = next ? '已经读到书末' : '已经是第一页'
      return
    }
    const animate = () => !disposed && !reducedMotion.value && !document.hidden && pendingTurns.value === 1 &&
      flow.value === 'paginated' && prefs.value.animation !== '无动画'
    const fade = prefs.value.animation === '淡入淡出'
    if (animate() && fade) {
      pageAnimation = viewport.value?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 70, fill: 'forwards' })
      await pageAnimation?.finished.catch(() => {})
    }
    if (disposed || !rendition || generation !== turnGeneration) return
    await (next ? rendition.next() : rendition.prev())
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    pageAnimation?.cancel()
    if (generation === turnGeneration && animate()) {
      // Clipping changes only paint. epub.js measures live text geometry for pagination and bookmarks.
      const frames = fade ? [{ opacity: 0 }, { opacity: 1 }] : [
        { clipPath: next ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' },
      ]
      pageAnimation = viewport.value?.animate(frames, { duration: fade ? 130 : 170, easing: 'ease-out' })
      await pageAnimation?.finished.catch(() => {})
    }
  }).catch(() => {
    error.value = '翻页失败，请从目录重新定位。'
  }).finally(() => {
    pageAnimation?.cancel()
    pageAnimation = undefined
    pendingTurns.value--
  })
}
function tapReadingArea(clientX: number) {
  if (!viewport.value || dialog.value?.open) return
  hideGuide()
  const { left, right, width } = viewport.value.getBoundingClientRect()
  const edgeWidth = width * (desktopPages ? 0.22 : 0.30)
  const rightSide = clientX >= right - edgeWidth
  if (controls.value !== 'off' && (rightSide || clientX <= left + edgeWidth)) turn(rightSide !== reversed.value)
  else focus.value = !focus.value
}
function keys(event: KeyboardEvent) {
  if (event.defaultPrevented || dialog.value?.open || event.isComposing) return
  const target = event.target as HTMLElement
  if (target?.closest?.('input,textarea,select,[contenteditable="true"],audio,video')) return
  if (event.ctrlKey || event.metaKey) {
    if (event.key.toLowerCase() === 'f') {
      event.preventDefault()
      showPanel('书内搜索')
    }
    return
  }
  if (event.altKey || event.shiftKey) return
  if (event.key === 'F3' && find.results.length) {
    event.preventDefault()
    visitSearchHit((find.active + 1) % find.results.length)
    return
  }
  if (target?.closest?.('.reader-sidebar')) {
    if (event.key === 'Escape') viewport.value?.focus()
    return
  }
  if (event.key === 'Escape') {
    if (!dismissTool()) emit('close')
    return
  }
  if (['ArrowRight', 'PageDown', 'ArrowLeft', 'PageUp'].includes(event.key)) {
    event.preventDefault()
    turn(event.key === 'PageDown' || (event.key.startsWith('Arrow') && (event.key === 'ArrowRight') !== reversed.value))
  }
}
async function followLink(anchor: Element, source: Contents) {
  const section = sections[source.sectionIndex]
  const hrefValue = anchor.getAttribute('href')?.trim() ?? ''
  if (/^https?:\/\//i.test(hrefValue)) {
    externalUrl.value = hrefValue
    lastAnchor = anchor
    showPanel('书外链接')
    return
  }
  const target = hrefValue && resolveLink(section.href, hrefValue)
  if (!target || !book?.spine.get(target)) {
    error.value = '链接对应的章节不存在。'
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
    const node = doc.getElementById(decodeURIComponent(fragment))
    if (disposed) return
    footnote.value = node?.textContent?.trim() || (node?.querySelector('img,svg') ? '这条脚注含有图片，可打开原页查看。' : '未找到脚注正文。')
    footnoteLabel.value = anchor.textContent?.trim() || '注释'
    footnoteTarget.value = node ? target : ''
    lastAnchor = anchor
    showPanel('脚注')
    await nextTick()
    placeFootnote()
    return
  }
  await jump(target, 'preview')
}
function placeFootnote() {
  // Footnotes are plain text. The EPUB remains isolated inside its iframe.
  notePlacement.value = {}
  if (!dialog.value || !lastAnchor || panel.value !== '脚注' || footnote.value.length > 160) return
  const frame = lastAnchor.ownerDocument.defaultView?.frameElement?.getBoundingClientRect()
  if (!frame) return
  const anchor = lastAnchor.getBoundingClientRect()
  const { width, height } = dialog.value.getBoundingClientRect()
  const y = frame.top + anchor.bottom + 10
  const above = frame.top + anchor.top - height - 10
  const top = y + height < innerHeight - 16 ? y : above
  if (top < 16 || width > innerWidth - 24) return
  const left = Math.max(12, Math.min(innerWidth - width - 12, frame.left + anchor.left - width / 2))
  notePlacement.value = { top: top + 'px', left: left + 'px', margin: '0' }
}
function viewTable(table: HTMLTableElement) {
  tableTitle.value = table.caption?.textContent?.trim() || chapter.value
  // Rebuild only the cell text and spans. Never move arbitrary book markup
  // into a privileged host document, and don't change the original CFI tree.
  tableRows.value = Array.from(table.rows, row => Array.from(row.cells, cell => ({
    text: cell.textContent?.trim() || '', heading: cell.localName === 'th',
    rowSpan: cell.rowSpan, columnSpan: cell.colSpan,
  })))
  lastAnchor = table
  showPanel('查看表格')
}
async function copyExternal() {
  try {
    await navigator.clipboard.writeText(externalUrl.value)
    status.value = '已复制链接'
    closePanel()
  } catch { dialog.value?.querySelector('textarea')?.select() }
}
function viewImage(image: HTMLImageElement) {
  const url = image.currentSrc || image.src
  if (!/^(blob:|data:image\/)/i.test(url)) return
  imageUrl.value = url
  imageAlt.value = image.alt || chapter.value
  imageZoom.value = 1
  lastAnchor = image
  showPanel('查看插图')
}
function bindContent(content: Contents) {
  applyStyle(content)
  const doc = content.document
  doc.defaultView?.frameElement?.setAttribute('title', labelFor(content.sectionIndex))
  doc.addEventListener('keydown', keys)
  doc.addEventListener('wheel', beginInput, { passive: true })
  doc.addEventListener('touchmove', beginInput, { passive: true })
  doc.querySelectorAll('table').forEach(table => {
    table.tabIndex = 0
    table.style.cursor = 'zoom-in'
    table.setAttribute('aria-description', '点按或按回车可展开表格')
    table.addEventListener('keydown', event => {
      if (event.target === table && event.key === 'Enter') {
        event.preventDefault()
        viewTable(table)
      }
    })
  })
  doc.querySelectorAll('img').forEach(image => {
    if (image.closest('a')) return
    image.tabIndex = 0
    image.setAttribute('role', 'button')
    image.setAttribute('aria-label', '查看插图 ' + image.alt)
    image.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        viewImage(image)
      }
    })
  })
  let touchX = 0,
    touchY = 0,
    swipeAt = 0
  let singleTouch = false
  let tapX: number | undefined
  doc.addEventListener(
    'touchstart',
    (e) => {
      singleTouch = e.touches.length === 1
      const touch = e.touches[0]
      const frame = content.window.frameElement
      tapX = frame && singleTouch ? frame.getBoundingClientRect().left + touch.clientX : undefined
      touchX = touch.screenX
      touchY = touch.screenY
    },
    { passive: true },
  )
  doc.addEventListener(
    'touchend',
    (e) => {
      const dx = e.changedTouches[0].screenX - touchX
      const dy = e.changedTouches[0].screenY - touchY
      if (!singleTouch || Math.max(Math.abs(dx), Math.abs(dy)) > 12) swipeAt = Date.now()
      if (
        singleTouch && !e.touches.length &&
        flow.value === 'paginated' &&
        !doc.getSelection()?.toString() &&
        Math.abs(dx) > 55 &&
        Math.abs(dx) > Math.abs(dy) * 1.6
      ) {
        turn((dx < 0) !== reversed.value)
      }
    },
    { passive: true },
  )
  doc.addEventListener(
    'click',
    (event) => {
      const tappedAt = tapX
      tapX = undefined
      if (doc.getSelection()?.toString() || Date.now() - swipeAt < 400) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      const anchor = (event.target as Element).closest?.('a')
      if (anchor) {
        event.preventDefault()
        event.stopImmediatePropagation()
        void followLink(anchor, content).catch(() => {
          status.value = '此链接无法打开。'
        })
        return
      }
      selection.value = undefined
      const image = (event.target as Element).closest?.('img')
      if (image) { viewImage(image); return }
      if ((event.target as Element).closest?.('button,input,select,textarea,[contenteditable="true"],audio,video')) return
      const table = (event.target as Element).closest?.('table')
      if (table) { viewTable(table); return }
      // The iframe spans the whole chapter. Hit-test against the visible page on both platforms.
      const frame = content.window.frameElement
      if (frame) tapReadingArea(tappedAt ?? (frame.getBoundingClientRect().left + event.clientX))
    },
    true,
  )
}
async function search() {
  lastSearchScroll = 0
  await runSearch()
}
function searchSelection(text: string) {
  cancelSelection()
  resetSearch()
  find.query = text.trim()
  showPanel('书内搜索')
  void search()
}
onMounted(async () => {
  motion.addEventListener('change', updateMotion)
  wide.addEventListener('change', onWidthChange)
  try {
    const tab = localStorage.getItem('readbox-sidebar')
    if (tab && dockTabs.includes(tab)) { pinned.value = true; dockTab.value = tab }
    const mode = localStorage.getItem('readbox-turn-areas')
    if (mode === 'off' || mode === 'reverse') controls.value = mode
  } catch { /* Docking is optional. */ }
  markChanges.addEventListener('change', receiveMarks)
  appearance.addEventListener('change', updateAppearance)
  window.addEventListener('keydown', keys)
  window.addEventListener('readbox-back', onReaderBack)
  window.addEventListener('resize', placeFootnote)
  try {
    const initial = await versionedBook(props.record.id)
    if (disposed) return
    marks.value = initial?.marks ?? []
    const file = await readFile(props.record.id).catch(cause => {
      missingFile.value = true
      throw cause
    })
    phase.value = '正在解析目录…'
    const opened = await openBook(await file.arrayBuffer())
    if (disposed) {
      closeBook(opened)
      return
    }
    book = opened
    sections = spineOf(book)
    initialize(book, sections)
    rightToLeft.value = (book.packaging.metadata as { direction?: string }).direction === 'rtl'
    ready.value = true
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
        const range = contents.window.getSelection()?.getRangeAt(0)
        const frame = contents.window.frameElement?.getBoundingClientRect()
        const rect = range?.getBoundingClientRect()
        selectionPoint.value = undefined
        if (frame && rect && desktopPages && innerWidth > 700) {
          const right = Math.max(210, viewport.value!.getBoundingClientRect().right - 195)
          const x = Math.max(195, Math.min(right, frame.left + rect.left + rect.width / 2))
          const y = frame.top + rect.top
          selectionPoint.value = { left: x + 'px', top: Math.min(innerHeight - 145, Math.max(62, y > 130 ? y - 62 : frame.top + rect.bottom + 8)) + 'px' }
        }
        selection.value = { cfi, quote, chapter: labelFor(contents.sectionIndex, range) }
        focus.value = false
      }
    })
    new Map(marks.value.filter(m => m.kind === 'highlight').map(m => [m.cfi, m])).forEach(highlight)
    void openingMarks(props.record.id).catch(cause => { if (!disposed) problems.value.marksSync = syncError(cause) })
    const localCfi = props.record.cfi
    let syncedCfi: string | undefined
    try {
      if (!props.targetCfi) {
        phase.value = '正在核对云端进度…'
        checkingCloud.value = true
        let skipped = false
        const skip = new Promise<null>(resolve => {
          dismissCloudCheck = () => { skipped = true; resolve(null) }
        })
        const check = openingPosition(props.record.id, props.record.pendingPosition, remote => {
          if (!disposed) remoteOffer.value = remote
        }, cause => { if (!disposed) problems.value.sync = syncError(cause) }).then(position => {
          if (!disposed && skipped && position && position.cfi !== localCfi) remoteOffer.value = position
          return position
        })
        const position = await Promise.race([check, skip])
        syncedCfi = position?.cfi
        positionTime = position?.updated || 0
      }
    } catch (cause) {
      problems.value.sync = syncError(cause)
    } finally {
      dismissCloudCheck = undefined
      checkingCloud.value = false
    }
    phase.value = '正在排版…'
    // Try saved positions before letting epub.js display the first page.
    const targets = new Set([props.targetCfi, syncedCfi, localCfi].filter((cfi): cfi is string => !!cfi))
    let restored = false
    for (const cfi of targets) {
      if (disposed) return
      try {
        if (book.spine.get(cfi)) {
          await displayTarget(cfi)
          restored = true
          break
        }
      } catch {
        // A stale CFI may fail to parse or display.
      }
      // Even a failed deep link is only a consultation. The fallback display
      // must not advance the saved position or change the book's completion.
      const source = cfi === props.targetCfi ? '书摘' : cfi === localCfi ? '本地阅读' : '云端阅读'
      status.value = source + '位置无法定位，将使用可用的阅读位置。'
    }
    if (disposed) return
    if (!restored) await displayTarget()
    if (!disposed) {
      error.value = ''
      const area = viewport.value!
      let width = area.clientWidth, height = area.clientHeight
      pageWidth.value = width
      pageHeight.value = height
      observer = new ResizeObserver(() => {
        if (!area.clientWidth || !area.clientHeight || (width === area.clientWidth && height === area.clientHeight)) return
        width = area.clientWidth
        height = area.clientHeight
        pageWidth.value = width
        pageHeight.value = height
        freezeProgress()
        rendition?.resize(width, height)
      })
      observer.observe(area)
    }
  } catch {
    error.value = missingFile.value ? '找不到本机原书。书摘仍在，可重新关联原文件。'
      : ready.value ? '本章无法打开，试试其他章节。' : '无法解析书籍，请检查本机文件。'
    focus.value = false
  } finally {
    loading.value = false
  }
})
onBeforeUnmount(() => {
  disposed = true
  motion.removeEventListener('change', updateMotion)
  pageAnimation?.cancel()
  wide.removeEventListener('change', onWidthChange)
  observer?.disconnect()
  markChanges.removeEventListener('change', receiveMarks)
  scheduleUpload('leave')
  stopSearch()
  hideGuide()
  clearTimeout(statusTimer)
  clearTimeout(reflowTimer)
  dismissCloudCheck?.()
  stopSpeaking()
  appearance.removeEventListener('change', updateAppearance)
  window.removeEventListener('keydown', keys)
  window.removeEventListener('readbox-back', onReaderBack)
  window.removeEventListener('resize', placeFootnote)
  if (book) closeBook(book)
})
</script>

<template>
  <main
    class="reader"
    @click.self="tapReadingArea($event.clientX)"
    :class="{ focused: focus, docked, night: theme === '夜读' }"
    :style="{ '--paper': colors[0], '--print': colors[1] }"
  >
    <button v-if="focus" class="show-reader-tools" @click="revealTools">显示阅读工具</button>
    <header class="reader-bar" :inert="focus" :aria-hidden="focus">
      <button ref="backButton" class="quiet" :aria-label="'返回' + returnTo" @click="emit('close')">
        <ArrowLeft /><span>{{ returnTo }}</span>
      </button>
      <button class="reader-title quiet" :aria-label="'书籍信息与操作说明，' + record.title" @click="showPanel('操作说明')">
        <MarqueeTitle :text="record.title" :focusable="false" /><small>{{ record.author }}</small>
      </button>
      <button v-if="desktopPages && wideWindow" class="icon" :aria-pressed="pinned" :aria-label="pinned ? '收起常驻侧栏' : '固定侧栏'" :title="pinned ? '收起常驻侧栏' : '固定侧栏'" @click="pinSidebar"><PanelRight /></button>
      <button class="icon" title="阅读时长" aria-label="阅读时长" @click="showPanel('阅读时长')"><Clock3 /></button>
      <button id="reader-bookmark" class="icon" :disabled="!location || pendingTurns > 0 || nb.saving"
        :title="bookmarked ? '移除或查看本页书签' : '加书签'" :aria-label="bookmarked ? '已加书签' : '加书签'"
        :aria-pressed="bookmarked" @click="bookmark"><Bookmark /></button>
      <button class="icon" title="收起工具，专注阅读" aria-label="专注阅读" @click="focus = true"><EyeOff /></button>
      <i v-if="location" class="reading-progress" aria-hidden="true" :style="{ width: percent + '%' }"></i>
    </header>
    <div
      class="reading-area"
      :class="{ spread: spreadVisible }"
      :style="{ maxWidth: maxReadingWidth + 'px', ...pagePadding }"
      @click="tapReadingArea($event.clientX)"
    >
      <div ref="viewport" tabindex="-1" class="viewport"></div>
      <div v-if="loading" class="reader-message" role="status" @click.stop>
        {{ phase }}
        <div class="reader-actions">
          <button v-if="checkingCloud" @click="dismissCloudCheck?.()">从本机打开</button>
          <button class="quiet" @click="emit('close')">取消打开</button>
        </div>
      </div>
    </div>
    <div v-if="helpShown && focus && !status && !error" class="reader-help" role="status">
      <button class="quiet" @click="revealTools">{{ userTurnGuide }}</button>
      <button class="icon" aria-label="知道了" @click="hideGuide"><X /></button>
    </div>
    <div v-if="error || status || remoteOffer || Object.keys(problems).length" class="reader-status" role="status">
      <div v-if="error || status" class="reader-notice">
        <span>{{ error || status }}</span>
        <button v-if="!error && nb.undoInfo && status === nb.feedback" class="quiet" :disabled="nb.saving" @click="nb.undo">撤销</button>
        <template v-if="error">
          <button v-if="missingFile" class="primary" @click="emit('repair')">重新关联原文件</button>
          <button v-if="ready" @click="retryChapter">重试</button>
          <button v-if="ready" @click="showPanel('目录')">打开目录</button>
          <button @click="emit('close')">退出阅读</button>
        </template>
        <button class="icon" aria-label="关闭提示" @click="clearStatus"><X /></button>
      </div>
      <div v-for="(message, key) in problems" :key="key" class="reader-notice">
        <span>{{ message }}</span>
        <button v-if="key === 'position' && !preview" @click="savePosition()">重新保存</button>
        <button v-else-if="key === 'sync' || key === 'marksSync'" @click="manageSync">检查同步</button>
        <button class="icon" aria-label="忽略此提醒" @click="delete problems[key]"><X /></button>
      </div>
      <div v-if="remoteOffer && !preview && !loading" class="reader-notice">
        <span>云端读到{{ remoteOffer.chapter }}（{{ remoteOffer.progress }}%），当前 {{ percent }}%</span>
        <button @click="showPanel('选择阅读位置')">比较位置</button>
        <button class="icon" aria-label="暂用本机进度" @click="remoteOffer = undefined"><X /></button>
      </div>
    </div>
    <aside v-if="preview && location && !selection && !panel && !previewHidden" class="reader-preview" aria-label="临时查阅">
      <div v-if="result" class="result-travel">
        <button class="icon" aria-label="上一处" :disabled="!find.active || jumping" @click="visitSearchHit(find.active - 1)"><ChevronLeft /></button>
        <button class="quiet" @click="showPanel('书内搜索')">{{ find.active + 1 }} / {{ find.results.length }} · 回列表</button>
        <button class="icon" aria-label="下一处" :disabled="find.active >= find.results.length - 1 || jumping" @click="visitSearchHit(find.active + 1)"><ChevronRight /></button>
        <button class="icon" aria-label="结束搜索" @click="resetSearch()"><X /></button>
      </div>
      <div>
        <small>查阅中</small>
        <button class="quiet" :disabled="jumping" :title="resumePoint.chapter" @click="leavePreview">回到原位</button>
        <button class="primary" :disabled="jumping" @click="commitPreview">从这里接着读</button>
      </div>
    </aside>
    <SpeechControls v-if="!selection && !preview && !panel" compact :player="player" @open="showPanel('朗读')" />
    <div v-if="selection && !panel && !focus" class="selection-tools" :class="{ anchored: selectionPoint }"
      :style="selectionPoint" @mousedown.prevent>
      <button @click="nb.copy(selection.quote)">复制</button>
      <button :disabled="nb.saving" @click="nb.save(false)">划线</button>
      <button @click="nb.write">写笔记</button>
      <button @click="searchSelection(selection.quote)">搜索</button>
      <button class="icon" aria-label="取消选择" @click="cancelSelection"><X /></button>
    </div>
    <footer class="reader-footer" :inert="focus" :aria-hidden="focus" :class="{ dragging: drawerOffset !== undefined }"
      :style="{ '--drawer-offset': (drawerOffset ?? 0) + 'px' }">
      <button class="drawer-handle" aria-label="收起阅读工具" title="收起阅读工具"
        @pointerdown="startDrawerDrag" @pointermove="moveDrawer" @pointerup="endDrawerDrag"
        @lostpointercapture="endDrawerDrag" @click="(!$event.detail || !movedHandle) && (focus = true)"></button>
      <div class="page-info">
        <button v-if="beforeJump" class="quiet return-position" :disabled="jumping" :title="'回到' + beforeJump.chapter" @click="undoJump">
          <ArrowLeft />返回跳转前
        </button>
        <button class="chapter-button quiet" :disabled="!location" aria-label="阅读进度与跳转" @click="openProgress">
          <span class="chapter-readout">
            <b>{{ chapter || '阅读进度' }}</b>
            <small v-if="location">{{ visiblePages }} / {{ location.start.displayed.total }} {{ flow === 'scrolled-doc' ? '屏' : '页' }} · 全书约 {{ percent }}%</small>
          </span>
          <ChevronDown />
        </button>
      </div>
      <nav class="reader-tools" aria-label="阅读工具">
        <button v-for="tool in toolbarTools" :key="tool.name" :aria-label="tool.name"
          :aria-pressed="docked && dockTabs.includes(tool.name) ? dockTab === tool.name : undefined"
          @click="showPanel(tool.name)">
          <component :is="tool.icon" />
          {{ tool.name === '书内搜索' ? '搜索' : tool.name === '阅读设置' ? '排版' : tool.name }}
        </button>
      </nav>
    </footer>
    <aside v-show="docked" class="reader-sidebar" aria-label="常驻侧栏">
      <div class="dock-tabs" role="group" aria-label="侧栏内容">
        <button v-for="tab in dockTabs" :key="tab" :aria-pressed="dockTab === tab" @click="showPanel(tab)">{{ tab === '书内搜索' ? '搜索' : tab }}</button>
      </div>
      <div ref="sidebarBody" class="reader-sidebar-body"></div>
    </aside>
    <dialog ref="dialog" class="reader-dialog" :class="{ 'page-proof': inspectingPage, 'image-viewer': panel === '查看插图' || panel === '查看表格', 'near-note': panel === '脚注' && footnote.length <= 160 }"
      :style="panel === '脚注' ? notePlacement : undefined"
      :aria-label="panel" @cancel.prevent="closePanel" @close="afterDialog">
      <button v-if="inspectingPage" class="return-to-settings" @click="inspectPage">返回排版设置</button>
      <header v-else class="panel-heading">
        <h2>{{ panel }}</h2>
        <button v-if="wideWindow && desktopPages && dockTabs.includes(panel)" class="quiet" @click="pinSidebar">
          <PanelRight />固定到侧栏
        </button>
        <button class="icon" aria-label="关闭面板" @click="closePanel"><X /></button>
      </header>
      <template v-if="panel === '阅读时长'">
        <dl class="time-stats">
          <dt>本次阅读</dt><dd>{{ duration(elapsed) }}</dd>
          <dt>本书累计</dt><dd>{{ duration((record.readingMs || 0) + elapsed) }}</dd>
        </dl>
        <small>仅统计本机。窗口失焦、隐藏、调整排版或处理错误时暂停计时。</small>
        <div class="reader-actions">
          <button @click="manualPause = !manualPause">{{ manualPause ? '继续计时' : '暂停计时' }}</button>
          <small v-if="manualPause" role="status">本次阅读已暂停计时。下次开书自动开始。</small>
        </div>
      </template>
      <template v-if="panel === '选择阅读位置' && remoteOffer">
        <p>本机 · {{ chapter }} · {{ percent }}%</p>
        <small>{{ new Date(record.lastRead || Date.now()).toLocaleString() }}</small>
        <p>云端 · {{ remoteOffer.chapter }} · {{ remoteOffer.progress }}%</p>
        <small>{{ new Date(remoteOffer.updated).toLocaleString() }}</small>
        <p>切换后保留上一次本机位置。</p>
        <div class="reader-actions">
          <button class="primary" @click="adoptRemote">转到云端位置</button>
          <button @click="remoteOffer = undefined; closePanel()">继续本机阅读</button>
        </div>
      </template>
      <template v-if="panel === '操作说明'">
        <h3 class="reader-book-name">{{ record.title }}</h3>
        <small>{{ record.author }} · {{ chapter }}</small>
        <p>{{ userTurnGuide }}。长按或拖动选择正文，可划线或记笔记。</p>
        <p v-if="desktopPages">方向键或 Page Up / Down 翻页，Ctrl + F 查找，F3 跳到下一处。按 Esc 显示工具，再按一次返回{{ returnTo }}。</p>
        <label>触区与横滑
          <select v-model="controls">
            <option value="auto">跟随书籍方向</option>
            <option value="reverse">左右对调</option>
            <option value="off">关闭点击翻页</option>
          </select>
        </label>
        <button @click="openProgress">查看进度与跳转</button>
      </template>
      <template v-if="panel === '阅读进度' && location">
        <p><strong>{{ chapter }}</strong> · 全书约 {{ percent }}%</p>
        <small>全书进度按章节文件估算。更改字号或版面后，本章页数会变化。</small>
        <form class="reader-jump" @submit.prevent="jumpToPage">
          <label>本章{{ flow === 'scrolled-doc' ? '屏数' : '页码' }}
            <input v-model.number="pageInput" type="number" :max="location.start.displayed.total" min="1" required />
            / {{ location.start.displayed.total }}
          </label>
          <button class="primary">跳转</button>
        </form>
        <div class="reader-adjacent">
          <button aria-label="上一章" :disabled="!adjacent(-1)" @click="jump(adjacent(-1)?.href || '')">上一章<small>{{ adjacent(-1)?.label }}</small></button>
          <button aria-label="下一章" :disabled="!adjacent(1)" @click="jump(adjacent(1)?.href || '')">下一章<small>{{ adjacent(1)?.label }}</small></button>
        </div>
        <div class="reader-actions">
          <button @click="closePanel(); turn(false)">{{ flow === 'scrolled-doc' ? '上一屏' : '上一页' }}</button>
          <button @click="closePanel(); turn(true)">{{ flow === 'scrolled-doc' ? '下一屏' : '下一页' }}</button>
          <button class="quiet" @click="showPanel('操作说明')"><HelpCircle />操作说明</button>
        </div>
      </template>
      <template v-if="panel === '书外链接'">
        <p>此链接通往书外，阅读器不会自动访问。</p>
        <textarea aria-label="外部网址" rows="3" readonly :value="externalUrl" @focus="($event.target as HTMLTextAreaElement).select()"></textarea>
        <button @click="copyExternal">复制地址</button>
      </template>
      <template v-if="panel === '查看插图'">
        <div class="reader-actions">
          <button :disabled="imageZoom <= 1" @click="imageZoom -= .5"><ZoomOut />缩小</button>
          <button @click="imageZoom = 1"><RotateCcw />还原</button>
          <button :disabled="imageZoom >= 4" @click="imageZoom += .5"><ZoomIn />放大</button>
          <output>{{ imageZoom * 100 }}%</output>
        </div>
        <div class="image-stage" tabindex="0"><img :src="imageUrl" :alt="imageAlt" :style="{ width: imageZoom * 100 + '%' }" /></div>
      </template>
      <div v-if="panel === '查看表格'" class="image-stage table-stage" tabindex="0">
        <table>
          <caption>{{ tableTitle }}</caption>
          <tr v-for="(row,i) in tableRows" :key="i">
            <component v-for="(cell,j) in row" :key="j" :is="cell.heading ? 'th' : 'td'"
              :rowspan="cell.rowSpan" :colspan="cell.columnSpan">{{ cell.text }}</component>
          </tr>
        </table>
      </div>
      <Teleport v-if="sidebarBody" :to="sidebarBody" :disabled="!docked">
        <div v-if="indexPanel === '目录'" ref="tocList" class="toc-list">
          <div class="toc-controls">
            <input v-model="tocQuery" type="search" placeholder="筛选章节" aria-label="筛选章节" />
            <div class="reader-actions">
              <button class="quiet" @click="revealCurrent">当前章节</button>
              <button v-if="toc.some(t => t.hasChildren) && !tocQuery" class="quiet" @click="foldAll">{{ folded.size ? '全部展开' : '全部折叠' }}</button>
            </div>
            <small v-if="fallback">未找到目录，按书内文件顺序显示。</small>
          </div>
          <p v-if="!visibleToc.length" role="status">没有匹配的章节。<button @click="tocQuery = ''">显示全部</button></p>
          <div v-for="t in visibleToc" :key="t.index" class="toc-row"
            :style="{ paddingInlineStart: Math.min(t.depth, 6) * 0.8 + 'rem' }">
            <button v-if="t.hasChildren" class="toc-group" :aria-expanded="!!tocQuery || !folded.has(t.index)"
              :disabled="!!tocQuery" @click="toggleVolume(t.index)">
              <ChevronRight />{{ t.label }}
            </button>
            <button v-if="t.href" :class="t.hasChildren ? 'icon toc-jump' : 'toc-chapter'"
              :aria-label="t.hasChildren ? '跳转到' + t.label : undefined"
              :aria-current="currentToc === t.index ? 'location' : undefined"
              @click="jump(t.href)">
              <template v-if="t.hasChildren">读本卷</template><template v-else>{{ t.label }}</template>
            </button>
          </div>
        </div>
      </Teleport>
      <Teleport v-if="sidebarBody" :to="sidebarBody" :disabled="!docked">
        <section v-if="indexPanel === '书内搜索'" ref="searchList" class="reader-find">
          <div class="toc-controls">
            <form class="search-form" @submit.prevent="search">
              <input ref="searchBox" v-model="find.query" type="search" placeholder="搜索全书正文" aria-label="搜索全书正文" @input="resetSearch" />
              <button v-if="find.running" type="button" @click="stopSearch">停止</button>
              <button v-else class="primary" :aria-label="docked ? '执行正文搜索' : '搜索'" :disabled="!find.query.trim()">搜索</button>
            </form>
            <p role="status">{{ find.message || '输入文字，在整本书中查找。' }}</p>
            <p v-if="find.incomplete.length">
              未读到{{ find.incomplete.map(i => labelFor(i)).join('、') }}
              <button class="quiet" :disabled="find.running" @click="runSearch('retry')">重试这些章节</button>
            </p>
          </div>
          <div class="entries">
            <button v-for="(r, i) in find.results" :key="r.cfi" :aria-current="find.active === i" @click="visitSearchHit(i)">
              <small>{{ i + 1 }} · {{ r.chapter }}</small>
              {{ r.before }}<mark>{{ r.hit }}</mark>{{ r.after }}
            </button>
          </div>
          <button v-if="find.more" @click="runSearch('continue')">继续查找</button>
          <button v-else-if="!find.running && find.message && !find.results.length" @click="find.query = ''; resetSearch(); focusSearch()">清除搜索词</button>
        </section>
      </Teleport>
      <Teleport v-if="sidebarBody" :to="sidebarBody" :disabled="!docked">
        <BookNotes v-if="indexPanel === '书摘'" :nb="nb" :marks="marks" :android="android" @jump="jump($event, 'preview')" />
      </Teleport>
      <NoteEditor :nb="nb" :panel="panel" :quote="selection?.quote" @list="showPanel('书摘')" />
      <SpeechControls v-if="panel === '朗读'" :player="player" :current="location?.start.cfi" @return="jump(player.anchor,'preview')" />
      <template v-if="panel === '脚注'">
        <small>{{ chapter }} · {{ footnoteLabel }}</small>
        <p class="footnote">{{ footnote }}</p>
        <button v-if="footnoteTarget" class="quiet" @click="jump(footnoteTarget, 'preview')"><ExternalLink />查看注释原页</button>
      </template>
      <div v-if="panel === '阅读设置' || panel === 'WebDAV 进度同步'" v-show="panel === '阅读设置' && !inspectingPage" class="preferences">
        <small v-if="preferenceError" role="alert">本机存储不可用，当前排版仅在本次阅读生效。</small>
        <ReadingPreferences v-model="prefs" :desktop="desktopPages" :palettes="palettes" :colors="colors"
          :theme="theme" :page-width="pageWidth" :page-height="pageHeight" @inspect="inspectPage"
          :chapter="chapter" :excerpt="excerpt" :reduced-motion="reducedMotion" />
        <small v-if="twoPage && !spreadVisible && location">当前为单栏。正文宽度达到 {{ minSpreadWidth }} 像素时显示双栏。</small>
        <button v-if="twoPage && !spreadVisible && docked" @click="pinSidebar">收起侧栏并查看正文</button>
        <div class="reader-actions">
          <button class="manage-sync" aria-label="管理同步" @click="manageSync">管理同步 · {{ syncSummary }}</button>
          <button v-if="davConfig && davConfig.scope !== 'none'" :disabled="syncing" @click="syncNow()">立即同步</button>
        </div>
        <small v-if="panel === '阅读设置' && davConfig && syncMessage" role="status">{{ syncMessage }}</small>
      </div>
      <div v-if="panel === 'WebDAV 进度同步'">
        <button class="quiet" @click="returnToPreferences">返回排版设置</button>
        <p>设置会应用到本机书库中所选的书籍。</p>
        <SyncSettings ref="syncSettings" @dismiss="dialog?.close()" />
      </div>
    </dialog>
  </main>
</template>
