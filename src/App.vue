<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch, watchEffect } from 'vue'
import {
  BookOpen,
  Book,
  BookCheck,
  LibraryBig,
  Heart,
  Clock3,
  Plus,
  House,
  NotebookPen,
  Activity,
  ChevronRight,
  Bookmark,
  Search,
  ArrowRight, ArchiveRestore, DatabaseBackup, Grid2X2, List, ArrowDown, ArrowUp, Check,
  Trash2,
  Settings2,
  Ellipsis,
  Cloud,
  X,
} from '@lucide/vue'
import BookCover from './components/BookCover.vue'
import DisplaySettings from './components/DisplaySettings.vue'
import SyncSettings from './components/SyncSettings.vue'
import Reader from './components/Reader.vue'
import ImportQueue from './components/ImportQueue.vue'
import BackupPanel from './components/BackupPanel.vue'
import ReadingTrend from './components/ReadingTrend.vue'
import LibraryMarks from './components/LibraryMarks.vue'
import { markChanges, type MarkChange } from './reader/marks'
import ShelfPanel from './components/ShelfPanel.vue'
import { vTilt } from './components/tilt'
import { duration } from './reader/reading-time'
import './library.css'
import { listBooks, listTrash, trashBooks, restoreBooks, restoreFile, getBook, readingState, removeBook, updateBookFlags, type ShelfBook } from './reader/library'
import { scheduleUpload, davConfig, syncSummary, syncNeedsAttention, syncing } from './reader/sync'
const desktop = window.readbox
const extensionHost = window.location.protocol === 'moz-extension:'
const books = ref<ShelfBook[]>([])
const active = ref<ShelfBook>()
const targetCfi = ref<string>()
const destinations = [
  { id: 'home', name: '书房', title: '我的书房', icon: House },
  { id: 'shelf', name: '书架', title: '我的书架', icon: LibraryBig },
  { id: 'marks', name: '书摘', title: '全库书摘', icon: NotebookPen },
  { id: 'activity', name: '足迹', title: '阅读足迹', icon: Activity },
] as const
type Destination = typeof destinations[number]['id']
function destination(value: unknown): Destination {
  return destinations.find(item => item.id === value)?.id ?? 'home'
}
const view = ref(destination(history.state?.view || location.hash.slice(1)))
const current = computed(() => destinations.find(item => item.id === view.value)!)
const markLimit = ref(50)
const libraryMarkQuery = ref('')
function updateShelfMarks(event: Event) {
  const { id, marks } = (event as CustomEvent<MarkChange>).detail
  const book = books.value.find(b => b.id === id)
  if (book) book.marks = marks
}
const reader = ref<InstanceType<typeof Reader>>()
const importer = ref<InstanceType<typeof ImportQueue>>()
const settings = ref<{ canClose?: () => boolean }>()
const readerKey = ref(0)
const marksBook = ref('')
const marksType = ref('全部')
const marksOrder = ref('按书籍')
const fromDetail = ref(false)
const layout = ref<'auto' | 'list' | 'grid'>('auto')
const phoneWidth = matchMedia('(max-width: 740px)')
const compact = ref(phoneWidth.matches)
const actualLayout = computed(() => layout.value === 'auto' ? (compact.value ? 'list' : 'grid') : layout.value)
const resize = () => { compact.value = phoneWidth.matches }
const favorites = ref(false)
const reverseOrder = ref(false)
const batch = ref<string[]>([])
const pageSize = 48
const shelfPage = ref(1)
const selecting = ref(false)
const selected = ref(new Set<string>())
const recycled = ref<ShelfBook[]>([])
const purge = ref<ShelfBook>()
const removing = ref<ShelfBook[]>([])
const loadError = ref('')
const noGoal = ref(false)
const returnIds = ref<string[]>([])
const selectionIds = computed(() => visible.value.filter(b => selected.value.has(b.id)).map(b => b.id))
const hasPending = (b: ShelfBook) => !!(b.pendingMarks || b.pendingPosition || Object.values(b.syncPositions ?? {}).some(state => state.pending))
const pendingCount = computed(() => removing.value.filter(hasPending).length)
const noticeUndo = ref<() => void>()
function inform(text: string, undo?: () => void) {
  notice.value = text
  noticeUndo.value = undo
}
function blocked() {
  loadError.value = '书库升级正在等待旧窗口关闭。请关闭其他 ReadBox 窗口。'
}
watchEffect(() => { document.title = (active.value?.title || current.value.title) + ' · ReadBox' })
watch(view, () => { selecting.value = false })
watch(selecting, value => { if (!value) selected.value.clear() })
watch(layout, value => {
  try { localStorage.setItem('readbox-shelf-layout', value) } catch { inform('布局仅在本次打开时生效。') }
})
const collection = ref<HTMLElement>()
const busy = ref(false)
const loaded = ref(false)
const notice = ref('')
const query = ref('')
const scope = ref('全部图书')
const order = ref('最近阅读')
type Panel = 'goal' | 'details' | 'sync' | 'settings' | 'trash' | 'remove' | 'backup'
const panel = ref<Panel>()
const panelTitles = { goal: '每日阅读目标', details: '书籍详情', sync: '进度同步', settings: '桌面设置', trash: '回收站', remove: '移到回收站', backup: '备份与恢复' }
let panelSerial = 0
const shelfPanel = ref<InstanceType<typeof ShelfPanel>>()
const source = ref<HTMLElement>()
const detailId = ref<string>()
const detail = computed(() => books.value.find(book => book.id === detailId.value))
const savingState = ref(false)
const stateError = ref('')
const goal = ref(20)
const draftGoal = ref<number | string>(20)
const goalError = ref('')
const validGoal = (value: number) => Number.isInteger(value) && value >= 1 && value <= 1440

function presentPanel(name: Panel, from?: HTMLElement, book?: ShelfBook) {
  panelSerial++
  purge.value = undefined
  if (name === 'trash') void refreshTrash()
  const trigger = document.activeElement as HTMLElement | null
  returnIds.value = [trigger?.id || '', book ? 'details-' + book.id : '']
  if (book) {
    const i = visible.value.indexOf(book)
    for (const adjacent of [visible.value[i + 1], visible.value[i - 1]]) {
      if (adjacent) returnIds.value.push('details-' + adjacent.id)
    }
  }
  panel.value = name
  source.value = from
  detailId.value = book?.id
  stateError.value = ''
  noGoal.value = goal.value === 0
  draftGoal.value = goal.value || 20
  goalError.value = ''
}
function showShelfPanel(name: Panel, from: HTMLElement, book?: ShelfBook) {
  if (panel.value) return
  // Only the Gecko host needs a URL marker to route its native Back gesture.
  rememberPlace()
  history.pushState({ ...history.state, shelfPanel: name, id: book?.id }, '', extensionHost ? '#shelf-panel' : undefined)
  presentPanel(name, from, book)
}
function canDismiss() {
  return !savingState.value && (settings.value?.canClose?.() ?? true)
}
function dismissPanel() {
  if (!canDismiss()) return
  if (history.state?.shelfPanel) history.back()
  else void shelfPanel.value?.close()
}
function saveGoal() {
  const value = noGoal.value ? 0 : Number(draftGoal.value)
  if (!noGoal.value && !validGoal(value)) {
    goalError.value = '请输入 1 至 1440 之间的整数。'
    return
  }
  try {
    localStorage.setItem('readbox-daily-goal', String(value))
    goal.value = value
    inform(value ? `每日目标已设为 ${value} 分钟。` : '已关闭每日目标，阅读时长仍会记录。')
    dismissPanel()
  } catch {
    goalError.value = '目标保存失败，请检查本机存储后重试。'
  }
}
const places = new Map<Destination, Place>()
function navigate(next: Destination, top = false) {
  if (next !== view.value) {
    fromDetail.value = false
    places.set(view.value, rememberPlace())
    inform('')
    const state = top ? undefined : places.get(next)
    const url = next === 'home' ? location.pathname : '#' + next
    if (extensionHost && view.value !== 'home') history.replaceState({ view: next }, '', url)
    else history.pushState({ view: next }, '', url)
    view.value = next
    if (state) {
      void restorePlace({ ...state, focus: undefined, anchor: state.anchor })
      return
    }
  }
  window.scrollTo(0, 0)
  void nextTick(() => document.getElementById('ready')?.focus({ preventScroll: true }))
}
function resetFilters() {
  batch.value = []
  query.value = ''
  scope.value = '全部图书'
  favorites.value = false
}
function showBatch(ids: string[] = []) {
  if (ids.length) previousFilter = { query: query.value, scope: scope.value, favorites: favorites.value, page: shelfPage.value }
  navigate('shelf', true)
  resetFilters()
  batch.value = ids
  selecting.value = false
}
let previousFilter: { query: string; scope: string; favorites: boolean; page: number } | undefined
function leaveBatch() {
  resetFilters()
  if (!previousFilter) return
  query.value = previousFilter.query
  scope.value = previousFilter.scope
  favorites.value = previousFilter.favorites
  shelfPage.value = Math.min(previousFilter.page, totalPages.value)
}
const byRecency = computed(() => [...books.value].sort((a, b) => b.lastRead - a.lastRead || b.added - a.added))
const featured = computed(() => byRecency.value.find(b => readingState(b) === '正在阅读') ?? byRecency.value.find(b => readingState(b) === '未读') ?? byRecency.value[0])
const recent = computed(() => byRecency.value.filter(book => book !== featured.value && book.lastRead).slice(0, 4))
const otherBooks = computed(() => recent.value.length ? recent.value : byRecency.value.filter(book => book !== featured.value).slice(0, 4))
function openText(book: ShelfBook) {
  return readingState(book) === '已读完' ? '再次打开' : book.lastRead ? '接着读' : '开始阅读'
}
const filters = [
  { name: '全部图书', icon: LibraryBig },
  { name: '未读', icon: Book },
  { name: '正在阅读', icon: Clock3 },
  { name: '已读完', icon: BookCheck },
]
const collator = new Intl.Collator('zh-CN', { numeric: true })
const normalize = (word: string) => word.normalize('NFKC').toLocaleLowerCase()
const filtered = computed(() => !!batch.value.length || scope.value !== '全部图书' || favorites.value || !!query.value.trim())
const descending = computed(() => ['最近阅读', '导入时间'].includes(order.value) !== reverseOrder.value)
const visible = computed(() => {
  const terms = normalize(query.value.trim()).split(/\s+/).filter(Boolean)
  const imported = new Set(batch.value)
  return books.value.filter(b => {
    if (imported.size && !imported.has(b.id)) return false
    if (favorites.value && !b.favorite) return false
    if (scope.value !== '全部图书' && scope.value !== readingState(b)) return false
    if (!terms.length) return true
    const haystack = normalize(b.title + ' ' + b.author)
    return terms.every(term => haystack.includes(term))
  }).sort((a, b) => {
    const difference = order.value === '导入时间' ? b.added - a.added
      : order.value === '最近阅读' ? b.lastRead - a.lastRead || b.added - a.added
      : order.value === '作者' ? collator.compare(a.author, b.author) : 0
    return (difference || collator.compare(a.title, b.title) || a.id.localeCompare(b.id)) * (reverseOrder.value ? -1 : 1)
  })
})
// Selection and ordering apply to all matches. Only the current range mounts
// buttons, covers and image URLs, even when restoring a deep reading location.
const totalPages = computed(() => Math.max(1, Math.ceil(visible.value.length / pageSize)))
const pageBooks = computed(() => visible.value.slice((shelfPage.value - 1) * pageSize, shelfPage.value * pageSize))
watch([query, scope, favorites, batch], () => selected.value.clear(), { flush: 'sync' })
watch([query, scope, favorites, batch, order, reverseOrder], () => { shelfPage.value = 1 }, { flush: 'sync' })
watch(totalPages, pages => { shelfPage.value = Math.min(shelfPage.value, pages) })
async function switchPage(page: number) {
  shelfPage.value = Math.max(1, Math.min(page, totalPages.value))
  await nextTick()
  const first = collection.value?.querySelector<HTMLButtonElement>('.book-main')
  first?.focus({ preventScroll: true })
  first?.scrollIntoView({ block: 'center' })
}
function showBookPage(ids: (string | undefined)[], fallback: number) {
  for (const element of ids) {
    if (!element) continue
    const id = element.replace(/^(open|details|shelf)-/, '')
    const index = visible.value.findIndex(b => b.id === id)
    if (index >= 0) {
      shelfPage.value = Math.floor(index / pageSize) + 1
      return
    }
  }
  shelfPage.value = Math.max(1, Math.min(fallback, totalPages.value))
}
function toggleSelect(book: ShelfBook) {
  if (selected.value.has(book.id)) selected.value.delete(book.id)
  else selected.value.add(book.id)
}
function context(event: MouseEvent, book: ShelfBook) {
  if (selecting.value) return
  if ((event as PointerEvent).pointerType === 'touch') {
    selecting.value = true
    toggleSelect(book)
    return
  }
  showShelfPanel('details', event.currentTarget as HTMLElement, book)
}
async function setFlag(ids: string[], key: 'favorite' | 'finished', value: boolean) {
  if (savingState.value || !ids.length) return
  savingState.value = true
  stateError.value = ''
  try {
    const changed = await updateBookFlags(ids, key, value)
    const affected = new Set(changed)
    for (const book of books.value) if (affected.has(book.id)) book[key] = value
    selecting.value = false
    if (changed.length && (ids.length > 1 || !visible.value.some(b => b.id === ids[0]))) {
      const hidden = filtered.value && !visible.value.some(book => affected.has(book.id))
      inform('已更新 ' + changed.length + ' 本书' + (hidden ? '，已移出当前筛选。' : '。'), () => setFlag(changed, key, !value))
    }
  } catch {
    const error = '本次更改未保存，请刷新书架后重试。'
    if (panel.value) stateError.value = error
    else inform(error)
  } finally { savingState.value = false }
}
function afterShelfPanel() {
  panel.value = undefined
  const ids = returnIds.value
  if (!source.value?.isConnected || ids.some(Boolean)) {
    if (view.value === 'shelf') showBookPage(ids, shelfPage.value)
    void nextTick(() => {
      const target = ids.map(id => document.getElementById(id)).find(Boolean)
        || collection.value?.querySelector<HTMLButtonElement>('.shelf-filters [aria-pressed="true"]')
        || document.getElementById('ready')
      target?.focus({ preventScroll: !!source.value?.isConnected })
    })
  }
}
let request = 0
async function refresh() {
  const generation = ++request
  try {
    const data = await listBooks()
    if (generation !== request) return false
    books.value = data
    loaded.value = true
    loadError.value = ''
    return true
  } catch {
    if (generation === request) loadError.value = loaded.value
      ? '书架更新失败，当前内容可能已过期。' : '无法读取本机书架，请检查可用存储空间后重试。'
    return false
  }
}
function rememberPlace() {
  const focused = document.activeElement?.closest<HTMLElement>('[data-place]')
  const anchor = [...document.querySelectorAll<HTMLElement>('.book-card, .library-mark')].find(el => el.getBoundingClientRect().bottom > 0)
  const place = {
    anchor: anchor?.id, top: anchor?.getBoundingClientRect().top, markPosition: focused?.dataset.position,
    favorites: favorites.value, reversed: reverseOrder.value, batch: [...batch.value], page: shelfPage.value,
    marksBook: marksBook.value, marksType: marksType.value, marksOrder: marksOrder.value,
    view: view.value, query: query.value, scope: scope.value, order: order.value,
    markQuery: libraryMarkQuery.value, limit: markLimit.value,
    y: window.scrollY, focus: focused?.id,
  }
  history.replaceState({ ...history.state, ...place }, '')
  return place
}
type Place = ReturnType<typeof rememberPlace>
async function restorePlace(place?: Partial<Place>) {
  fromDetail.value = !!history.state?.detailLink
  view.value = destination(place?.view ?? location.hash.slice(1))
  if (place?.query !== undefined) query.value = place.query
  if (place?.scope) scope.value = place.scope
  if (place?.order) order.value = place.order
  if (place?.markQuery !== undefined) libraryMarkQuery.value = place.markQuery
  if (place?.marksBook !== undefined) marksBook.value = place.marksBook
  if (place?.marksType) marksType.value = place.marksType
  if (place?.marksOrder) marksOrder.value = place.marksOrder
  if (place?.reversed !== undefined) reverseOrder.value = place.reversed
  if (place?.favorites !== undefined) favorites.value = place.favorites
  if (place?.batch) batch.value = [...place.batch]
  if (place?.limit) markLimit.value = place.limit
  if (view.value === 'shelf') showBookPage([place?.focus, place?.anchor], place?.page ?? 1)
  await nextTick()
  window.scrollTo(0, place?.y ?? 0)
  const anchor = place?.anchor ? document.getElementById(place.anchor) : undefined
  if (anchor && place?.top !== undefined && place.y) window.scrollBy(0, anchor.getBoundingClientRect().top - place.top)
  const target = (place?.focus ? document.getElementById(place.focus) : undefined)
    ?? (place?.markPosition ? [...document.querySelectorAll<HTMLElement>('.library-mark')].find(el => el.dataset.position === place.markPosition) : undefined)
  const fallback = document.getElementById('ready')
  if (target) {
    target.focus({ preventScroll: true })
    const bounds = target.getBoundingClientRect()
    if (bounds.bottom <= 0 || bounds.top >= innerHeight) target.scrollIntoView({ block: 'center' })
  } else if (place) fallback?.focus({ preventScroll: true })
}
function openReader(book: ShelfBook, cfi?: string) {
  if (busy.value || savingState.value) {
    inform('正在处理书籍，请稍后再打开。')
    return
  }
  const replace = !!history.state?.shelfPanel
  const place = replace ? history.state : rememberPlace()
  panel.value = undefined
  if (extensionHost) {
    // The Android Back button opens a fresh shelf document.
    sessionStorage.setItem('readbox-return-place', JSON.stringify(place))
    const target = new URL(window.location.pathname, location.href)
    target.searchParams.set('book', book.id)
    if (cfi) target.searchParams.set('at', cfi)
    if (replace) window.location.replace(target.href)
    else window.location.assign(target.href)
    return
  }
  targetCfi.value = cfi
  active.value = book
  if (!noticeUndo.value) notice.value = ''
  const state = { book: book.id, cfi, view: view.value }
  if (replace) history.replaceState(state, '')
  else history.pushState(state, '')
}
function backToShelf() {
  if (extensionHost) window.location.replace(window.location.pathname)
  else history.back()
}
async function handleBack(event: PopStateEvent) {
  if (active.value && extensionHost) {
    reader.value?.dismissTool()
    return
  }
  if (active.value && reader.value?.dismissTool()) {
    history.pushState({ book: active.value.id, view: view.value }, '')
    return
  }
  if (event.state?.book) {
    targetCfi.value = event.state.cfi
    active.value = books.value.find(book => book.id === event.state.book)
    return
  }
  if (panel.value) {
    if (!canDismiss()) {
      history.pushState({ ...history.state, shelfPanel: panel.value, id: detailId.value }, '', extensionHost ? '#shelf-panel' : undefined)
      return
    }
    await shelfPanel.value?.close()
    return
  }
  if (active.value) {
    active.value = undefined
    await refresh()
  }
  await restorePlace(event.state)
  if (event.state?.shelfPanel) restoreShelfPanel()
}
function restoreShelfPanel() {
  const state = history.state
  const name: Panel = state?.shelfPanel
  if (!Object.hasOwn(panelTitles, name) || name === 'remove') return
  const book = books.value.find(item => item.id === state.id)
  if (name === 'details' && !book) return
  const trigger = name === 'details' ? document.getElementById('shelf-' + state.id)
    : document.querySelector<HTMLElement>('[data-panel="' + name + '"]')
  presentPanel(name, trigger ?? undefined, book)
}
function showBookMarks(book: ShelfBook) {
  panel.value = undefined
  history.pushState({ view: 'marks', detailLink: true }, '', '#marks')
  fromDetail.value = true
  view.value = 'marks'
  marksBook.value = book.id
  marksType.value = '全部'
  markLimit.value = 50
  libraryMarkQuery.value = ''
  void nextTick(() => {
    window.scrollTo(0, 0)
    document.getElementById('ready')?.focus()
  })
}
function returnToDetail() {
  history.back()
}
async function refreshTrash() {
  stateError.value = ''
  try { recycled.value = await listTrash() }
  catch { stateError.value = '无法读取回收站，请关闭后重试。' }
}
async function prepareRemoval(ids: string[], from?: HTMLElement) {
  if (savingState.value || !ids.length) return
  const serial = panelSerial
  savingState.value = true
  try {
    const wanted = new Set(ids)
    const rows = ids.length === 1 ? [await getBook(ids[0])] : (await listBooks()).filter(book => wanted.has(book.id))
    if (serial !== panelSerial) return
    removing.value = rows.filter((book): book is ShelfBook => !!book && !book.trashedAt)
    if (removing.value.length !== ids.length) throw new Error()
    if (from) showShelfPanel('remove', from)
    else panel.value = 'remove'
    await nextTick()
    document.getElementById('cancel-removal')?.focus()
  } catch {
    const error = '无法确认最新状态，请刷新后重试。'
    if (panel.value) stateError.value = error
    else inform(error)
  } finally { savingState.value = false }
}
function cancelRemoval() {
  if (detail.value) {
    panel.value = 'details'
    void nextTick(() => document.getElementById('move-book')?.focus())
  } else dismissPanel()
}
async function erase() {
  if (savingState.value || !removing.value.length) return
  savingState.value = true
  const ids = removing.value.map(b => b.id)
  const serial = panelSerial
  try {
    await trashBooks(ids)
    selecting.value = false
    const removed = new Set(ids)
    books.value = books.value.filter(b => !removed.has(b.id))
    inform('已将 ' + ids.length + ' 本书移至回收站。', () => recover(ids))
    savingState.value = false
    if (serial === panelSerial && panel.value === 'remove') dismissPanel()
  } catch {
    stateError.value = '移除失败，请重试。'
  } finally { savingState.value = false }
}
async function recover(ids: string[]) {
  if (savingState.value) return
  savingState.value = true
  stateError.value = ''
  try {
    await restoreBooks(ids)
    await refresh()
    const restored = new Set(ids)
    recycled.value = recycled.value.filter(b => !restored.has(b.id))
    inform('已恢复 ' + ids.length + ' 本书及本机阅读记录。')
  } catch {
    if (panel.value) stateError.value = '恢复失败，请重试。'
    else inform('恢复失败，请在回收站重试。')
  } finally { savingState.value = false }
}
async function destroy() {
  if (!purge.value || savingState.value) return
  savingState.value = true
  const id = purge.value.id
  try {
    await removeBook(id)
    recycled.value = recycled.value.filter(b => b.id !== id)
    purge.value = undefined
    inform('已永久删除本机副本。')
  } catch {
    stateError.value = '删除失败，请重试。'
  } finally { savingState.value = false }
}
function repair(book: ShelfBook) {
  const picker = document.createElement('input')
  picker.type = 'file'
  picker.accept = '.epub,application/epub+zip'
  picker.onchange = async () => {
    const file = picker.files?.[0]
    if (!file || savingState.value) return
    savingState.value = true
    try {
      await restoreFile(book.id, file)
      if (active.value?.id === book.id) readerKey.value++
      else if (detail.value?.id === book.id) stateError.value = '已关联原文件，阅读记录已保留。'
      else inform('已重新关联原文件。')
    } catch (error) {
      const reason = error instanceof Error ? error.message : '请选择相同版本的原 EPUB。'
      if (active.value) window.alert('无法重新关联。' + reason)
      else stateError.value = '无法重新关联。' + reason
    } finally { savingState.value = false }
  }
  picker.click()
}
function libraryKeys(event: KeyboardEvent) {
  if (active.value || panel.value || event.isComposing) return
  if (event.key === 'Escape' && selecting.value) { selecting.value = false; return }
  if (!(event.ctrlKey || event.metaKey)) return
  if (event.key.toLowerCase() === 'f') {
    event.preventDefault()
    if (view.value !== 'marks' && view.value !== 'shelf') navigate('shelf')
    void nextTick(() => document.querySelector<HTMLInputElement>('.search input')?.focus())
  }
  if (event.key.toLowerCase() === 'o' && !busy.value) {
    event.preventDefault()
    importer.value?.pick()
  }
}
async function restorePage() {
  await refresh()
  if (extensionHost) {
    const url = new URL(location.href)
    const id = url.searchParams.get('book')
    active.value = books.value.find(book => book.id === id)
    if (active.value) {
      targetCfi.value = url.searchParams.get('at') ?? undefined
      if (targetCfi.value) {
        url.searchParams.delete('at')
        history.replaceState(history.state, '', url)
      }
      sessionStorage.setItem('readbox-in-reader', '1')
      const saved = sessionStorage.getItem('readbox-return-place')
      if (saved) view.value = destination(JSON.parse(saved).view)
      return
    }
    if (sessionStorage.getItem('readbox-in-reader')) {
      sessionStorage.removeItem('readbox-in-reader')
      scheduleUpload('leave')
      const saved = sessionStorage.getItem('readbox-return-place')
      sessionStorage.removeItem('readbox-return-place')
      if (saved) {
        const place: Place = JSON.parse(saved)
        const state = { ...place, shelfPanel: undefined }
        if (place.view === 'home') history.replaceState(state, '', location.pathname)
        else if (location.hash !== '#' + place.view) history.pushState(state, '', '#' + place.view)
        await restorePlace(place)
        return
      }
    }
  } else if (history.state?.book) {
    active.value = books.value.find(book => book.id === history.state.book)
    if (active.value) {
      targetCfi.value = history.state.cfi
      return
    }
  }
  await restorePlace(history.state)
  if (history.state?.shelfPanel) restoreShelfPanel()
}
function pageShown(event: PageTransitionEvent) {
  if (event.persisted) void restorePage()
}
onMounted(() => {
  phoneWidth.addEventListener('change', resize)
  markChanges.addEventListener('change', updateShelfMarks)
  try {
    const stored = localStorage.getItem('readbox-daily-goal')
    if (stored === '0' || validGoal(Number(stored))) goal.value = Number(stored)
    const savedLayout = localStorage.getItem('readbox-shelf-layout')
    if (savedLayout === 'grid' || savedLayout === 'list') layout.value = savedLayout
  } catch { inform('无法读取偏好，暂用默认布局和每日目标。') }
  window.addEventListener('keydown', libraryKeys)
  window.addEventListener('readbox-db-blocked', blocked)
  void restorePage()
  window.addEventListener('pageshow', pageShown)
  window.addEventListener('popstate', handleBack)
})
onUnmounted(() => {
  phoneWidth.removeEventListener('change', resize)
  window.removeEventListener('keydown', libraryKeys)
  window.removeEventListener('readbox-db-blocked', blocked)
  markChanges.removeEventListener('change', updateShelfMarks)
  window.removeEventListener('popstate', handleBack)
  window.removeEventListener('pageshow', pageShown)
})
</script>

<template>
  <ImportQueue ref="importer" v-model:busy="busy" :refresh="refresh" :view="view" :reading="!!active" :blocked="!!active || !!panel || savingState || selecting" :books="books"
    @open="openReader" @batch="showBatch" @trash="showShelfPanel('trash', $event)" />
  <Reader v-if="active" :key="readerKey" @repair="repair(active)" ref="reader" :record="active" :return-to="current.name" :target-cfi="targetCfi" @close="backToShelf" />
  <div v-else class="library" :class="{ 'android-library': extensionHost }">
    <aside class="library-rail" aria-label="书房侧栏">
      <button class="brand" aria-label="返回书房顶部" :title="view === 'home' ? '回到顶部' : '返回书房'" @click="navigate('home')">
        <span class="brand-mark"><BookOpen /></span><strong>ReadBox</strong>
      </button>
      <!-- A fixed descendant of a scrolled-away header disappears from GeckoView's accessibility tree. -->
      <Teleport to="body" :disabled="!compact">
        <nav class="destinations" aria-label="主导航">
          <button v-for="item in destinations" :key="item.id" :aria-current="view === item.id ? 'page' : undefined" @click="navigate(item.id)">
            <component :is="item.icon" /><span>{{ item.name }}</span>
          </button>
        </nav>
      </Teleport>
      <div class="rail-actions">
        <button class="sync-button" :class="{ attention: syncNeedsAttention, syncing }" data-panel="sync" aria-label="进度同步" aria-describedby="sync-overview" :title="syncSummary" @click="showShelfPanel('sync', $event.currentTarget as HTMLElement)"><Cloud /><span>进度同步<small id="sync-overview">{{ syncSummary }}</small></span></button>
        <button v-if="desktop" title="桌面设置" data-panel="settings" aria-label="桌面设置" :disabled="busy" @click="showShelfPanel('settings', $event.currentTarget as HTMLElement)"><Settings2 /><span>桌面设置</span></button>
      </div>
    </aside>
    <main class="shelf">
      <header class="heading">
        <h1 id="ready" tabindex="-1">{{ current.title }}</h1>
        <button v-if="view === 'marks' && fromDetail" class="text-button" @click="returnToDetail">返回书籍详情</button>
        <button v-if="view === 'shelf' || (view === 'home' && books.length)" class="primary import-action" :disabled="busy" @click="importer?.pick()">
          <Plus />导入 EPUB
        </button>
      </header>
      <div v-if="notice" class="notice" role="status">
        {{ notice }}<button v-if="noticeUndo" :disabled="savingState" @click="noticeUndo(); noticeUndo = undefined; notice = ''">撤销</button>
        <button class="icon" aria-label="关闭提示" @click="inform('')"><X /></button>
      </div>
      <div v-if="loadError" role="alert" class="notice">{{ loadError }}<button @click="refresh">重试</button></div>
      <div v-if="!loaded && view !== 'activity'">
        <div v-if="!loadError" class="feature-placeholder" role="status">正在读取书架…<i class="skeleton" aria-hidden="true"></i></div>
      </div>
      <div v-else-if="view === 'home'" class="home-layout">
        <div v-if="!featured" class="first-visit">
          <section class="welcome">
            <div class="welcome-copy">
              <h2>把第一本书放进书架</h2>
              <p>选择一本无 DRM 的 EPUB，或一次导入多本。<br />原书和阅读记录保存在本机。</p>
              <button class="primary import-action" :disabled="busy" @click="importer?.pick()"><Plus />导入 EPUB</button>
              <small v-if="!extensionHost">也可以将文件拖到这里</small>
            </div>
            <div class="welcome-art" aria-hidden="true">
              <i v-for="i in 3" :key="i"></i>
            </div>
          </section>
          <div class="sample-row">
            <BookCover title="书页之间" />
            <div><h3>书页之间</h3><small>内置短篇集，试读后会加入书架，可随时移除。</small></div>
            <button :disabled="busy" @click="importer?.startSample()"><BookOpen />开始试读</button>
          </div>
        </div>
        <template v-else>
          <div class="feature-frame">
            <section v-tilt class="feature" :class="{ available: !busy }" @click="!busy && openReader(featured)">
              <i class="ribbon" aria-hidden="true"></i>
              <div class="feature-copy">
                <span class="kicker"><Bookmark />{{ readingState(featured) === '已读完' ? '已读完' : featured.lastRead ? '继续阅读' : '最近加入' }}</span>
                <h2>{{ featured.title }}</h2>
                <p>{{ featured.author }}{{ featured.sample ? ' · 内置试读' : '' }}</p>
                <small v-if="featured.lastRead">{{ featured.chapter }} · 约 {{ featured.progress }}%<span v-if="featured.marks.length"> · {{ featured.marks.length }} 条书摘</span></small>
                <button id="resume-book" data-place class="feature-action" :disabled="busy" @click.stop="openReader(featured)">
                  {{ openText(featured) }}<ArrowRight />
                </button>
              </div>
              <div class="feature-art"><BookCover :title="featured.title" :cover="featured.cover" /></div>
              <button class="icon home-more" aria-label="书籍详情" title="书籍详情" @click.stop="showShelfPanel('details', ($event.currentTarget as HTMLElement).closest('section')!, featured)"><Ellipsis /></button>
            </section>
          </div>
          <ReadingTrend summary :goal="goal" :books="books" @open="navigate('activity')" @edit-goal="showShelfPanel('goal', $event)" />
          <section v-if="otherBooks.length" class="recent-section">
            <div class="section-heading">
              <h2>{{ recent.length ? '最近阅读' : '最近加入' }}</h2>
              <button class="text-button" @click="showBatch()">查看全部 {{ books.length }} 本<ChevronRight /></button>
            </div>
            <div class="recent-list">
              <button v-for="book in otherBooks" :id="'recent-' + book.id" :key="book.id" data-place class="recent-book" :disabled="busy" @click="openReader(book)">
                <BookCover :title="book.title" :cover="book.cover" />
                <span><strong>{{ book.title }}</strong><small>{{ book.chapter || book.author }}</small></span>
                <small>{{ readingState(book) === '正在阅读' ? book.progress + '%' : readingState(book) }}</small><ChevronRight />
              </button>
            </div>
          </section>
        </template>
      </div>
      <section v-else-if="view === 'shelf'" ref="collection" class="collection" aria-label="本地书架">
        <label v-if="extensionHost" class="search-label" for="shelf-search">搜索书名或作者</label>
        <div class="collection-controls">
          <div class="search">
            <Search />
            <input id="shelf-search" v-model="query" aria-label="搜索书名或作者" :placeholder="extensionHost ? '输入关键词' : compact ? '书名或作者' : '搜索书名或作者'" type="search" enterkeyhint="search"
              @keydown.esc="if (!$event.isComposing) { if (query) query = ''; else ($event.target as HTMLElement).blur() }" />
            <button v-if="query" class="icon" aria-label="清空搜索" @click="query = ''"><X /></button>
          </div>
          <label class="value-picker sort">
            <select v-model="order" aria-label="书架排序" @change="reverseOrder = false">
              <option>最近阅读</option><option>导入时间</option><option>书名</option><option>作者</option>
            </select>
          </label>
          <button class="icon" :aria-label="descending ? '降序，切换到升序' : '升序，切换到降序'" title="切换排序方向" @click="reverseOrder = !reverseOrder"><ArrowDown v-if="descending" /><ArrowUp v-else /></button>
          <div class="view-switch">
            <button class="icon" aria-label="封面视图" title="封面视图" :aria-pressed="actualLayout === 'grid'" @click="layout = 'grid'"><Grid2X2 /></button>
            <button class="icon" aria-label="列表视图" title="列表视图" :aria-pressed="actualLayout === 'list'" @click="layout = 'list'"><List /></button>
          </div>
        </div>
        <div class="shelf-tools">
          <nav class="shelf-filters" aria-label="书架筛选">
            <button v-for="f in filters" :key="f.name" :aria-pressed="scope === f.name" @click="scope = f.name">
              <component :is="f.icon" />{{ f.name }}
            </button>
          </nav>
          <button class="filter-heart" :aria-pressed="favorites" aria-label="我的收藏" title="只看收藏" @click="favorites = !favorites"><Heart /><span>只看收藏</span></button>
        </div>
        <div class="result-tools">
          <span class="results-count" role="status">{{ filtered ? '匹配 ' + visible.length + ' 本，共 ' + books.length + ' 本' : books.length + ' 本图书' }}</span>
          <label v-if="totalPages > 1" class="value-picker range-picker">
            <select aria-label="跳到书架范围" :value="shelfPage" @change="switchPage(Number(($event.target as HTMLSelectElement).value))">
              <option v-for="n in totalPages" :key="n" :value="n">第 {{ (n - 1) * pageSize + 1 }}–{{ Math.min(n * pageSize, visible.length) }} 本</option>
            </select>
          </label>
          <button v-if="batch.length" class="text-button" @click="leaveBatch">返回原筛选</button>
          <button v-if="filtered && visible.length" class="text-button" @click="resetFilters">清除筛选</button>
          <div class="book-tools">
            <button class="compact-switch" :aria-label="actualLayout === 'list' ? '封面视图' : '列表视图'" @click="layout = actualLayout === 'list' ? 'grid' : 'list'">
              <Grid2X2 v-if="actualLayout === 'list'" /><List v-else />
            </button>
            <button data-panel="backup" aria-label="备份与恢复" title="备份与恢复" :disabled="busy" @click="showShelfPanel('backup', $event.currentTarget as HTMLElement)"><DatabaseBackup /><span>备份与恢复</span></button>
            <button data-panel="trash" aria-label="回收站" title="回收站" :disabled="busy" @click="showShelfPanel('trash', $event.currentTarget as HTMLElement)"><Trash2 /><span>回收站</span></button>
            <button v-if="visible.length" :aria-pressed="selecting" @click="selecting = !selecting">{{ selecting ? '取消选择' : '选择' }}</button>
          </div>
        </div>
        <div v-if="selecting" class="bulk-tools">
          <label><input type="checkbox" :disabled="savingState || !visible.length" :checked="!!visible.length && visible.length === selectionIds.length" :indeterminate="!!selectionIds.length && selectionIds.length < visible.length"
            @change="selected = selectionIds.length === visible.length ? new Set() : new Set(visible.map(b => b.id))" />全选匹配项（{{ selectionIds.length }}/{{ visible.length }}）</label>
          <button :disabled="savingState || !selectionIds.length" @click="setFlag(selectionIds, 'favorite', true)">收藏</button>
          <button :disabled="savingState || !selectionIds.length" @click="setFlag(selectionIds, 'favorite', false)">取消收藏</button>
          <button :disabled="savingState || !selectionIds.length" @click="setFlag(selectionIds, 'finished', true)">标记读完</button>
          <button :disabled="savingState || !selectionIds.length" @click="setFlag(selectionIds, 'finished', false)">取消读完</button>
          <button :disabled="savingState || !selectionIds.length" @click="prepareRemoval(selectionIds, $event.currentTarget as HTMLElement)">移除</button>
        </div>
        <div v-if="visible.length" class="book-grid" :class="'layout-' + actualLayout">
          <article v-for="(book, i) in pageBooks" :id="'shelf-' + book.id" :key="book.id" class="book-card"
            :class="{ chosen: selecting && selected.has(book.id), arrive: i < 10 }"
            :style="{ '--entry-delay': i * 26 + 'ms' }" @contextmenu.prevent="context($event, book)">
            <button :id="'open-' + book.id" data-place class="book-main" :disabled="busy || (savingState && selecting)" :aria-pressed="selecting ? selected.has(book.id) : undefined"
              @click="selecting ? toggleSelect(book) : openReader(book)">
              <span v-if="selecting" class="choose-book"><Check v-if="selected.has(book.id)" /></span>
              <span class="book-stage"><BookCover :cover="book.cover" :title="book.title" /></span>
              <span class="book-caption">
                <strong :title="book.title">{{ book.title }}</strong>
                <small>{{ book.author }}{{ book.sample ? ' · 内置试读' : '' }}</small>
                <small v-if="book.chapter" class="read-at">{{ book.chapter }}</small>
              </span>
            </button>
            <div class="book-meta">
              <small>{{ readingState(book) === '正在阅读' ? '已读 ' + book.progress + '%' : readingState(book) }}</small>
              <template v-if="!selecting">
                <button class="icon quick-heart" :disabled="savingState" :aria-pressed="book.favorite" :aria-label="(book.favorite ? '取消收藏' : '收藏') + '《' + book.title + '》'"
                  :title="book.favorite ? '取消收藏' : '收藏'" @click="setFlag([book.id], 'favorite', !book.favorite)"><Heart /></button>
                <button :id="'details-' + book.id" data-place class="icon" :aria-label="visible.length === 1 ? '书籍详情' : '书籍详情 · ' + book.title"
                  :aria-describedby="'open-' + book.id" title="书籍详情" @click="showShelfPanel('details', ($event.currentTarget as HTMLElement).closest('article')!, book)"><Ellipsis /></button>
              </template>
            </div>
          </article>
        </div>
        <div v-else class="empty"><LibraryBig /><p>{{ books.length ? '没有符合条件的书籍' : '书架还是空的' }}</p>
          <button v-if="books.length" @click="resetFilters">清除筛选</button>
          <small v-else>使用上方“导入 EPUB”选择一本或多本无 DRM 电子书。</small>
        </div>
        <nav v-if="totalPages > 1" class="shelf-pages" aria-label="书架分页">
          <button :disabled="shelfPage <= 1" @click="switchPage(shelfPage - 1)">上一页</button>
          <span role="status" aria-atomic="true">第 {{ shelfPage }} / {{ totalPages }} 页</span>
          <button :disabled="shelfPage >= totalPages" @click="switchPage(shelfPage + 1)">下一页</button>
        </nav>
      </section>
      <LibraryMarks v-else-if="view === 'marks'" v-model="libraryMarkQuery" v-model:limit="markLimit" v-model:book="marksBook" v-model:kind="marksType"
        v-model:order="marksOrder" :books="books" @open="openReader" @import="importer?.pick()" @sync="showShelfPanel('sync', $event)" @shelf="showBatch()" />
      <ReadingTrend v-else :goal="goal" :books="books" @read="openReader" @edit-goal="showShelfPanel('goal', $event)" />
    </main>
    <ShelfPanel v-if="panel" ref="shelfPanel" :source="source" :title="panelTitles[panel]" @dismiss="dismissPanel" @closed="afterShelfPanel">
      <SyncSettings v-if="panel === 'sync'" ref="settings" @dismiss="dismissPanel" />
      <DisplaySettings v-else-if="panel === 'settings'" ref="settings" @dismiss="dismissPanel" />
      <BackupPanel v-else-if="panel === 'backup'" @restored="refresh" />
      <form v-else-if="panel === 'goal'" data-reveal class="goal-form" novalidate @submit.prevent="saveGoal">
        <label for="daily-goal">每天想读多少分钟？</label>
        <input id="daily-goal" v-model="draftGoal" required type="number" min="1" max="1440" step="1" inputmode="numeric"
          :disabled="noGoal" aria-describedby="goal-help goal-error" :aria-invalid="!!goalError" @input="goalError = ''" />
        <small id="goal-help">1 至 1440 分钟，仅在本机生效。</small>
        <div class="goal-options" role="group" aria-label="常用目标">
          <button v-for="n in [10, 20, 30, 60]" :key="n" type="button" :aria-pressed="!noGoal && draftGoal === n" @click="draftGoal = n; noGoal = false; goalError = ''">{{ n }} 分钟</button>
        </div>
        <label><input v-model="noGoal" type="checkbox" @change="goalError = ''" />暂不设目标，继续记录阅读时长</label>
        <p v-if="goalError" id="goal-error" role="alert">{{ goalError }}</p>
        <div class="detail-actions"><button type="submit" class="primary">保存目标</button><button type="button" @click="dismissPanel">取消</button></div>
      </form>
      <section v-else-if="panel === 'trash'" data-reveal>
        <template v-if="purge">
          <h3>永久删除《{{ purge.title }}》？</h3>
          <p>本机副本、进度、{{ purge.marks.length }} 条书摘、笔记草稿、未上传的变更和删除记录将无法恢复。原始文件、按日总时长和云端已有副本不受影响。</p>
          <p v-if="hasPending(purge)" class="warning">有本地变更尚未上传。需要保留时，请先恢复图书，再备份或同步。</p>
          <button :disabled="savingState" @click="purge = undefined">取消</button>
          <button class="danger" :disabled="savingState" @click="destroy">确认永久删除</button>
        </template>
        <template v-else-if="recycled.length">
          <p>回收站中的图书保留在本机，暂停同步，直至恢复或永久删除。</p>
          <button :disabled="savingState" @click="recover(recycled.map(book => book.id))">全部恢复</button>
          <article v-for="book in recycled" :key="book.id" class="bin-row">
            <BookCover :cover="book.cover" :title="book.title" />
            <div>
              <strong>{{ book.title }}</strong>
              <small>{{ new Date(book.trashedAt!).toLocaleDateString() }} 移除 · {{ book.marks.length }} 条书摘</small>
              <button :disabled="savingState" @click="recover([book.id])"><ArchiveRestore />恢复</button>
              <button class="text-button warning" :disabled="savingState" @click="purge = book">永久删除</button>
            </div>
          </article>
        </template>
        <p v-else>回收站是空的。移除的图书和阅读记录可在这里恢复。</p>
      </section>
      <section v-else-if="panel === 'remove'" data-reveal>
        <h3>移除{{ removing.length === 1 ? '《' + removing[0].title + '》' : '所选 ' + removing.length + ' 本书' }}？</h3>
        <p>本机书籍、阅读位置和 {{ removing.reduce((n,b) => n + b.marks.length, 0) }} 条书摘将移至回收站，可随时恢复。不会删除原始文件、云端已有副本或按日总时长。</p>
        <p v-if="!davConfig" class="warning">未配置同步，阅读记录仅保存在本机。</p>
        <template v-else>
          <p v-if="!davConfig.syncMarks">书摘同步未开启，新的笔记仅保存在本机。</p>
          <p v-if="pendingCount" class="warning">{{ pendingCount }} 本有本机变更，移除后暂停上传。可取消操作，先完成备份或同步。</p>
        </template>
        <button id="cancel-removal" :disabled="savingState" @click="cancelRemoval">取消</button>
        <button class="danger" :disabled="savingState" @click="erase">确认移除</button>
      </section>
      <template v-else-if="detail">
        <div class="detail-heading">
          <BookCover :cover="detail.cover" :title="detail.title" />
          <div data-reveal><h3>{{ detail.title }}</h3><small>{{ detail.author }}</small>
            <small>{{ detail.chapter || '尚未记录章节' }}<span v-if="detail.lastRead"> · 约 {{ detail.progress }}%</span></small>
          </div>
        </div>
        <div data-reveal>
          <div class="detail-actions">
            <button class="primary" :disabled="busy || savingState" @click="openReader(detail)">{{ openText(detail) }}<ArrowRight /></button>
            <button :disabled="savingState" :aria-pressed="detail.favorite" @click="setFlag([detail.id], 'favorite', !detail.favorite)"><Heart />{{ detail.favorite ? '取消收藏' : '收藏' }}</button>
          </div>
          <button class="mark-link" :disabled="savingState" @click="showBookMarks(detail)"><NotebookPen />本书书摘<span>{{ detail.marks.length }} 条</span><ChevronRight /></button>
          <dl class="detail-facts">
            <dt>阅读状态</dt><dd>{{ readingState(detail) }}{{ readingState(detail) === '已读完' && detail.progress < 100 ? '，保留当前位置' : '' }}</dd>
            <dt>本机累计</dt><dd>{{ duration(detail.readingMs || 0) }}</dd>
            <dt>加入书架</dt><dd>{{ new Date(detail.added).toLocaleDateString() }}</dd>
          </dl>
          <div class="detail-actions">
            <button :disabled="savingState" @click="setFlag([detail.id], 'finished', readingState(detail) !== '已读完')">{{ readingState(detail) === '已读完' ? '取消读完标记' : '标记为已读完' }}</button>
            <button :disabled="savingState" @click="repair(detail)">重新关联原文件</button>
          </div>
          <div class="remove-book">
            <button id="move-book" class="text-button" :disabled="savingState" @click="prepareRemoval([detail.id])"><Trash2 />移除书籍</button>
          </div>
        </div>
      </template>
      <p v-if="stateError" role="alert">{{ stateError }}</p>
    </ShelfPanel>
  </div>
</template>
