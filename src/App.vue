<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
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
  ArrowRight,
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
import MarqueeTitle from './components/MarqueeTitle.vue'
import ReadingTrend from './components/ReadingTrend.vue'
import LibraryMarks from './components/LibraryMarks.vue'
import { markChanges, type MarkChange } from './reader/marks'
import ShelfPanel from './components/ShelfPanel.vue'
import { vTilt } from './components/tilt'
import { duration } from './reader/reading-time'
import './library.css'
import { listBooks, readingState, removeBook, updateBook, type ShelfBook } from './reader/library'
import { scheduleUpload } from './reader/sync'
import { importBook } from './reader/epub'
import sample from './assets/书页之间.epub?inline&url'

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
const picker = ref<HTMLInputElement>()
const collection = ref<HTMLElement>()
const busy = ref(false)
const loaded = ref(false)
const notice = ref('')
const query = ref('')
const scope = ref('全部图书')
const order = ref('最近阅读')
type Panel = 'goal' | 'details' | 'sync' | 'settings'
const panel = ref<Panel>()
const panelTitles = { goal: '每日阅读目标', details: '书籍详情', sync: '进度同步', settings: '桌面设置' }
const confirmingRemoval = ref(false)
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
  confirmingRemoval.value = false
  panel.value = name
  source.value = from
  detailId.value = book?.id
  stateError.value = ''
  draftGoal.value = goal.value
  goalError.value = ''
}
function showShelfPanel(name: Panel, from: HTMLElement, book?: ShelfBook) {
  if (panel.value) return
  // Only the Gecko host needs a URL marker to route its native Back gesture.
  rememberPlace()
  history.pushState({ ...history.state, shelfPanel: name, id: book?.id }, '', extensionHost ? '#shelf-panel' : undefined)
  presentPanel(name, from, book)
}
function dismissPanel() {
  if (history.state?.shelfPanel) history.back()
  else void shelfPanel.value?.close()
}
function saveGoal() {
  const value = Number(draftGoal.value)
  if (!validGoal(value)) return
  try {
    localStorage.setItem('readbox-daily-goal', String(value))
    goal.value = value
    dismissPanel()
  } catch {
    goalError.value = '目标保存失败，请检查本机存储后重试。'
  }
}
function navigate(next: Destination) {
  if (next !== view.value) {
    rememberPlace()
    history.pushState({ view: next }, '', next === 'home' ? location.pathname : '#' + next)
    view.value = next
  }
  window.scrollTo(0, 0)
  void nextTick(() => document.getElementById('ready')?.focus({ preventScroll: true }))
}
const byRecency = computed(() => [...books.value].sort((a, b) => b.lastRead - a.lastRead || b.added - a.added))
const featured = computed(() => byRecency.value[0])
const recent = computed(() => byRecency.value.filter(book => book.lastRead).slice(0, 4))
const filters = [
  { name: '全部图书', icon: LibraryBig },
  { name: '未读', icon: Book },
  { name: '正在阅读', icon: Clock3 },
  { name: '已读完', icon: BookCheck },
  { name: '我的收藏', icon: Heart },
]
const visible = computed(() =>
  books.value
    .filter((b) => {
      if (scope.value === '我的收藏' && !b.favorite) return false
      if (scope.value !== '全部图书' && scope.value !== '我的收藏' && scope.value !== readingState(b)) return false
      return (b.title + ' ' + b.author).toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())
    })
    .sort((a, b) => {
      if (order.value === '导入时间') return b.added - a.added
      if (order.value === '最近阅读') return b.lastRead - a.lastRead || b.added - a.added
      if (order.value === '作者') {
        const byAuthor = a.author.localeCompare(b.author, 'zh-CN')
        if (byAuthor) return byAuthor
      }
      return a.title.localeCompare(b.title, 'zh-CN')
    }),
)

async function toggleFinished(book: ShelfBook) {
  if (savingState.value) return
  savingState.value = true
  stateError.value = ''
  const finished = readingState(book) !== '已读完'
  try {
    await updateBook(book.id, record => { record.finished = finished })
    const current = books.value.find(item => item.id === book.id)
    if (current) current.finished = finished
  } catch {
    stateError.value = '阅读状态保存失败，请重试。'
  } finally {
    savingState.value = false
  }
}

function afterShelfPanel() {
  panel.value = undefined
  if (source.value && !source.value.isConnected) {
    void nextTick(() => collection.value?.querySelector<HTMLButtonElement>('.shelf-filters [aria-pressed="true"]')?.focus())
  }
}

async function refresh() {
  try {
    books.value = await listBooks()
    loaded.value = true
  } catch {
    notice.value = '无法读取本机书架，请检查可用存储空间后重试。'
  }
}
async function ingest(files: File[], openAfter = false) {
  if (busy.value || !files.length) return
  busy.value = true
  notice.value = ''
  let added = 0,
    duplicates = 0
  const failures: string[] = []
  let lastId = ''
  for (const file of files) {
    try {
      const item = await importBook(file)
      lastId = item.id
      if (item.added) added++
      else duplicates++
    } catch (error) {
      failures.push(
        file.name +
          (error instanceof DOMException && error.name === 'QuotaExceededError'
            ? '（存储空间不足）'
            : '（无法读取，请选择有效的无 DRM EPUB）'),
      )
    }
  }
  await refresh()
  notice.value = [added && '已加入 ' + added + ' 本', duplicates && duplicates + ' 本已在书架', ...failures]
    .filter(Boolean)
    .join(' · ')
  busy.value = false
  if (openAfter && lastId) {
    const book = books.value.find((b) => b.id === lastId)
    if (book) openReader(book)
  }
}
function choose(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  void ingest(files, files.length === 1)
}
async function startSample() {
  const bytes = Uint8Array.from(atob(sample.split(',')[1]), (c) => c.charCodeAt(0))
  await ingest([new File([bytes], '书页之间.epub')], true)
}
function rememberPlace() {
  const focused = document.activeElement?.closest<HTMLElement>('[data-place]')
  const place = {
    view: view.value, query: query.value, scope: scope.value, order: order.value,
    markQuery: libraryMarkQuery.value, limit: markLimit.value,
    y: window.scrollY, focus: focused?.id,
  }
  history.replaceState({ ...history.state, ...place }, '')
  return place
}
type Place = ReturnType<typeof rememberPlace>
async function restorePlace(place?: Partial<Place>) {
  view.value = destination(place?.view ?? location.hash.slice(1))
  if (place?.query !== undefined) query.value = place.query
  if (place?.scope) scope.value = place.scope
  if (place?.order) order.value = place.order
  if (place?.markQuery !== undefined) libraryMarkQuery.value = place.markQuery
  if (place?.limit) markLimit.value = place.limit
  await nextTick()
  window.scrollTo(0, place?.y ?? 0)
  const target = place?.focus ? document.getElementById(place.focus) : undefined
  const fallback = document.getElementById('ready')
  if (target) {
    target.focus({ preventScroll: true })
    const bounds = target.getBoundingClientRect()
    if (bounds.bottom <= 0 || bounds.top >= innerHeight) target.scrollIntoView({ block: 'center' })
  } else if (place) fallback?.focus({ preventScroll: true })
}
function openReader(book: ShelfBook, cfi?: string) {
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
  notice.value = ''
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
  if (!Object.hasOwn(panelTitles, name)) return
  const book = books.value.find(item => item.id === state.id)
  if (name === 'details' && !book) return
  const trigger = name === 'details' ? document.getElementById('shelf-' + state.id)
    : document.querySelector<HTMLElement>('[data-panel="' + name + '"]')
  presentPanel(name, trigger ?? undefined, book)
}
async function erase() {
  if (!detail.value || savingState.value) return
  savingState.value = true
  try {
    await removeBook(detail.value.id)
    await refresh()
    dismissPanel()
  } catch {
    stateError.value = '移除失败，请重试。'
  } finally {
    savingState.value = false
  }
}
async function toggleFavorite(book: ShelfBook) {
  if (savingState.value) return
  savingState.value = true
  stateError.value = ''
  try {
    await updateBook(book.id, (b) => {
      b.favorite = !b.favorite
    })
    await refresh()
  } catch {
    stateError.value = '收藏保存失败，请重试。'
  } finally {
    savingState.value = false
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
  markChanges.addEventListener('change', updateShelfMarks)
  try {
    const stored = Number(localStorage.getItem('readbox-daily-goal'))
    if (validGoal(stored)) goal.value = stored
  } catch { /* The default goal also works with storage disabled. */ }
  void restorePage()
  window.addEventListener('pageshow', pageShown)
  window.addEventListener('popstate', handleBack)
})
onUnmounted(() => {
  markChanges.removeEventListener('change', updateShelfMarks)
  window.removeEventListener('popstate', handleBack)
  window.removeEventListener('pageshow', pageShown)
})
</script>

<template>
  <Reader v-if="active" ref="reader" :record="active" :return-to="current.name" :target-cfi="targetCfi" @close="backToShelf" />
  <div v-else class="library" :class="{ 'android-library': extensionHost }" @dragover.prevent @drop.prevent="ingest(Array.from($event.dataTransfer?.files || []))">
    <aside class="library-rail" aria-label="书房侧栏">
      <button class="brand" aria-label="返回书房顶部" @click="navigate('home')">
        <span class="brand-mark"><BookOpen /></span><strong>ReadBox</strong>
      </button>
      <nav class="destinations" aria-label="主导航">
        <button v-for="item in destinations" :key="item.id" :aria-current="view === item.id ? 'page' : undefined" @click="navigate(item.id)">
          <component :is="item.icon" /><span>{{ item.name }}</span>
        </button>
      </nav>
      <div class="rail-actions">
        <button data-panel="sync" aria-label="进度同步" @click="showShelfPanel('sync', $event.currentTarget as HTMLElement)"><Cloud /><span>进度同步</span></button>
        <button v-if="desktop" data-panel="settings" aria-label="桌面设置" :disabled="busy" @click="showShelfPanel('settings', $event.currentTarget as HTMLElement)"><Settings2 /><span>桌面设置</span></button>
      </div>
    </aside>
    <main class="shelf">
      <header class="heading">
        <h1 id="ready" tabindex="-1">{{ current.title }}</h1>
        <button v-if="view === 'home' || view === 'shelf'" class="primary import-action" :disabled="busy" @click="picker?.click()">
          <Plus />{{ busy ? '正在导入…' : '导入 EPUB' }}
        </button>
      </header>
      <input ref="picker" type="file" multiple accept=".epub,application/epub+zip" hidden @change="choose" />
      <p v-if="notice" role="status" class="notice">
        {{ notice }}<button class="icon" aria-label="关闭提示" @click="notice = ''"><X /></button>
      </p>
      <div v-if="view === 'home'" class="home-layout">
        <div v-if="loaded" class="feature-frame"><section v-tilt class="feature">
          <i class="ribbon" aria-hidden="true"></i>
          <div class="feature-copy">
            <span class="kicker">
              <Bookmark :size="15" />
              {{ featured ? (featured.lastRead ? '继续阅读' : '最近加入') : '内置试读' }}
            </span>
            <h2><MarqueeTitle :text="featured?.title || '书页之间'" /></h2>
            <p>{{ featured ? featured.author : '三篇关于阅读的短随笔' }}</p>
            <small v-if="featured?.lastRead">
              {{ featured.chapter }} · {{ featured.progress }}%<span v-if="featured.marks.length"> · {{ featured.marks.length }} 条书摘</span>
            </small>
            <button
              :disabled="busy"
              id="resume-book" data-place class="feature-action"
              @click="featured ? openReader(featured) : startSample()"
            >
              {{ featured?.lastRead ? '接着读' : featured ? '开始阅读' : '开始试读' }}
              <ArrowRight :size="17" />
            </button>
          </div>
          <div class="feature-art">
            <BookCover :title="featured?.title || '书页之间'" :cover="featured?.cover" />
          </div>
        </section></div>
        <div v-else class="feature-placeholder" role="status">
          <span>{{ notice ? '无法读取本机书架' : '正在读取书架…' }}</span>
          <i v-if="!notice" class="skeleton" aria-hidden="true"></i>
          <button v-else @click="refresh">重试</button>
        </div>
        <ReadingTrend summary :goal="goal" @open="navigate('activity')" @edit-goal="showShelfPanel('goal', $event)" />
        <section class="recent-section">
          <div class="section-heading"><h2>最近阅读</h2><button class="text-button" @click="navigate('shelf')">查看书架<ChevronRight /></button></div>
          <div v-if="recent.length" class="recent-list">
            <button v-for="book in recent" :id="'recent-' + book.id" :key="book.id" data-place class="recent-book" @click="openReader(book)">
              <BookCover :title="book.title" :cover="book.cover" />
              <span><strong>{{ book.title }}</strong><small>{{ book.chapter || book.author }}</small></span>
              <small>{{ book.progress }}%</small><ChevronRight />
            </button>
          </div>
          <div v-else-if="loaded" class="empty recent-empty"><BookOpen /><p>还没有阅读记录</p><small>打开一本书，下次就能从这里接着读。</small></div>
        </section>
      </div>
      <section v-else-if="view === 'shelf'" ref="collection" class="collection" aria-label="本地书架">
        <label class="search-label" for="shelf-search">搜索书名或作者</label>
        <div class="collection-controls">
          <div class="search">
            <Search />
            <input id="shelf-search" v-model="query" type="search" enterkeyhint="search" />
          </div>
          <label class="value-picker sort">
            <select v-model="order" aria-label="书架排序">
              <option>最近阅读</option>
              <option>导入时间</option>
              <option>书名</option>
              <option>作者</option>
            </select>
          </label>
        </div>
        <nav class="shelf-filters" aria-label="书架筛选">
          <button
            v-for="f in filters"
            :key="f.name"
            :aria-pressed="scope === f.name"
            @click="scope = f.name"
          >
            <component :is="f.icon" />
            {{ f.name }}
          </button>
        </nav>
        <p class="results-count" role="status">{{ visible.length }} 本图书</p>
        <div v-if="visible.length" class="book-grid">
          <article v-for="(book, i) in visible" :id="'shelf-' + book.id" :key="book.id" class="book-card" :style="{ '--entry-delay': Math.min(i, 8) * 32 + 'ms' }">
            <button :id="'open-' + book.id" data-place class="book-main" @click="openReader(book)">
              <span class="book-stage"><BookCover :cover="book.cover" :title="book.title" /></span>
              <span class="book-caption"><strong><MarqueeTitle :text="book.title" :focusable="false" /></strong><small>{{ book.author }}</small></span>
            </button>
            <div class="book-meta"><small>{{ readingState(book) === '正在阅读' ? '已读 ' + book.progress + '%' : readingState(book) }}</small>
              <button :id="'details-' + book.id" data-place class="icon" aria-label="书籍详情" title="书籍详情" @click="showShelfPanel('details', ($event.currentTarget as HTMLElement).closest('article')!, book)"><Ellipsis /></button>
            </div>
          </article>
        </div>
        <div v-else-if="loaded" class="empty"><LibraryBig /><p>{{ books.length ? '没有符合条件的书籍' : '书架还是空的' }}</p>
          <button v-if="books.length" @click="query = ''; scope = '全部图书'">清除筛选</button>
          <button v-else :disabled="busy" @click="picker?.click()">选择 EPUB 文件</button>
        </div>
      </section>
      <LibraryMarks v-else-if="view === 'marks'" v-model="libraryMarkQuery" v-model:limit="markLimit" :books="books" @open="openReader" />
      <ReadingTrend v-else :goal="goal" @edit-goal="showShelfPanel('goal', $event)" />
    </main>
    <ShelfPanel v-if="panel" ref="shelfPanel" :source="source" :title="panelTitles[panel]" @dismiss="dismissPanel" @closed="afterShelfPanel">
      <SyncSettings v-if="panel === 'sync'" />
      <DisplaySettings v-else-if="panel === 'settings'" />
      <form v-else-if="panel === 'goal'" data-reveal class="goal-form" @submit.prevent="saveGoal">
        <label for="daily-goal">每天想读多少分钟？</label>
        <input id="daily-goal" v-model="draftGoal" required type="number" min="1" max="1440" step="1" inputmode="numeric" />
        <div class="goal-options" aria-label="常用目标">
          <button v-for="n in [10, 20, 30, 60]" :key="n" type="button" :aria-pressed="draftGoal === n" @click="draftGoal = n">{{ n }} 分钟</button>
        </div>
        <p v-if="goalError" role="alert">{{ goalError }}</p>
        <button type="submit" class="primary">保存目标</button>
      </form>
      <template v-else-if="detail">
        <div class="detail-heading">
          <BookCover :cover="detail.cover" :title="detail.title" />
          <div data-reveal><h3>{{ detail.title }}</h3><small>{{ detail.author }}</small></div>
        </div>
        <div data-reveal>
          <dl class="detail-facts">
            <dt>阅读状态</dt><dd>{{ readingState(detail) }}</dd>
            <dt>读到</dt><dd>{{ detail.chapter || '尚未记录章节' }}</dd>
            <dt>阅读进度</dt><dd>{{ detail.progress }}%</dd>
            <dt>本书累计</dt><dd>{{ duration(detail.readingMs || 0) }}</dd>
            <dt>书摘</dt><dd>{{ detail.marks.length }} 条</dd>
          </dl>
          <div class="detail-actions">
            <button class="primary" @click="openReader(detail)">{{ detail.lastRead ? '接着读' : '开始阅读' }}<ArrowRight /></button>
            <button :disabled="savingState" :aria-pressed="detail.favorite" @click="toggleFavorite(detail)"><Heart />{{ detail.favorite ? '取消收藏' : '收藏' }}</button>
            <button :disabled="savingState" @click="toggleFinished(detail)">{{ readingState(detail) === '已读完' ? '取消读完标记' : '标记为已读完' }}</button>
          </div>
          <div class="remove-book">
            <template v-if="confirmingRemoval">
              <p role="alert">移除《{{ detail.title }}》及本机的阅读进度、书签和笔记？</p>
              <button :disabled="savingState" @click="confirmingRemoval = false">取消</button>
              <button class="danger" :disabled="savingState" @click="erase">确认移除</button>
            </template>
            <button v-else class="text-button" @click="confirmingRemoval = true"><Trash2 />移除书籍</button>
          </div>
          <p v-if="stateError" role="alert">{{ stateError }}</p>
        </div>
      </template>
    </ShelfPanel>
  </div>
</template>
