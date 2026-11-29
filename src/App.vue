<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import {
  BookOpen,
  Book,
  BookCheck,
  LibraryBig,
  Heart,
  Clock3,
  FolderPlus,
  Search,
  ArrowRight,
  Trash2,
  Settings2,
  Info,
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
const marksView = ref(false)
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
const modal = ref<HTMLDialogElement>()
const syncSettings = ref(false)
const deleting = ref<ShelfBook>()
const panel = ref<'goal' | 'details'>()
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

function presentPanel(name: 'goal' | 'details', from?: HTMLElement, book?: ShelfBook) {
  panel.value = name
  source.value = from
  detailId.value = book?.id
  stateError.value = ''
  draftGoal.value = goal.value
  goalError.value = ''
}
function showShelfPanel(name: 'goal' | 'details', from: HTMLElement, book?: ShelfBook) {
  if (panel.value) return
  // Only the Gecko host needs a URL marker to route its native Back gesture.
  history.pushState({ shelfPanel: name, id: book?.id }, '', extensionHost ? '#shelf-panel' : undefined)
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
function jumpToTrend() {
  document.getElementById('trend')?.scrollIntoView()
}
const featured = computed(
  () => [...books.value].sort((a, b) => b.lastRead - a.lastRead || b.added - a.added)[0],
)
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
function windowTop() {
  window.scrollTo({ top: 0 })
}
async function startSample() {
  const bytes = Uint8Array.from(atob(sample.split(',')[1]), (c) => c.charCodeAt(0))
  await ingest([new File([bytes], '书页之间.epub')], true)
}
function openReader(book: ShelfBook, cfi?: string) {
  const replace = !!history.state?.shelfPanel
  panel.value = undefined
  if (extensionHost) {
    const target = new URL(window.location.href)
    target.hash = ''
    target.searchParams.set('book', book.id)
    if (cfi) {
      target.searchParams.set('at', cfi)
      sessionStorage.setItem('readbox-shelf-marks', libraryMarkQuery.value)
    }
    if (replace) window.location.replace(target.href)
    else window.location.assign(target.href)
    return
  }
  targetCfi.value = cfi
  active.value = book
  notice.value = ''
  if (replace) history.replaceState({ book: book.id }, '')
  else history.pushState({ book: book.id }, '')
}
function backToShelf() {
  if (extensionHost) window.location.replace(window.location.pathname)
  else history.back()
}
function handleBack(event: PopStateEvent) {
  if (event.state?.shelfPanel) {
    restoreShelfPanel()
    return
  }
  if (panel.value) {
    void shelfPanel.value?.close()
    return
  }
  if (extensionHost) {
    reader.value?.dismissTool()
    return
  }
  if (event.state?.book && !active.value) {
    targetCfi.value = undefined
    active.value = books.value.find((b) => b.id === event.state.book)
    return
  }
  if (active.value && reader.value?.dismissTool()) {
    history.pushState({ book: active.value.id }, '')
    return
  }
  active.value = undefined
  void nextTick(refresh)
}
function restoreShelfPanel() {
  const state = history.state
  if (state?.shelfPanel === 'goal') {
    presentPanel('goal', document.querySelector<HTMLElement>('[data-goal]') ?? undefined)
  } else if (state?.shelfPanel === 'details') {
    const book = books.value.find(item => item.id === state.id)
    if (book) presentPanel('details', document.getElementById('shelf-' + book.id) ?? undefined, book)
    else history.replaceState(null, '', location.pathname + location.search)
  }
}
async function showDialog(book?: ShelfBook, sync = false) {
  syncSettings.value = sync
  deleting.value = book
  await nextTick()
  modal.value?.showModal()
}
async function erase() {
  if (!deleting.value) return
  try {
    await removeBook(deleting.value.id)
    await refresh()
    modal.value?.close()
  } catch {
    notice.value = '移除失败，请重试。'
    modal.value?.close()
  }
}
async function toggleFavorite(book: ShelfBook) {
  try {
    await updateBook(book.id, (b) => {
      b.favorite = !b.favorite
    })
    await refresh()
  } catch {
    notice.value = '收藏保存失败，请重试。'
  }
}
async function restorePage() {
  await refresh()
  if (history.state?.shelfPanel) restoreShelfPanel()
  if (extensionHost) {
    const url = new URL(window.location.href)
    const id = url.searchParams.get('book')
    targetCfi.value = url.searchParams.get('at') ?? undefined
    if (targetCfi.value) {
      url.searchParams.delete('at')
      history.replaceState(history.state, '', url)
    }
    active.value = books.value.find(book => book.id === id)
    // GeckoView uses separate documents for the reader and shelf, including
    // native Back. Run the leave upload in the surviving shelf document.
    if (active.value) sessionStorage.setItem('readbox-in-reader', '1')
    else if (sessionStorage.getItem('readbox-in-reader')) {
      const previous = sessionStorage.getItem('readbox-shelf-marks')
      if (previous !== null) {
        marksView.value = true
        libraryMarkQuery.value = previous
        sessionStorage.removeItem('readbox-shelf-marks')
        void nextTick(() => collection.value?.scrollIntoView())
      }
      sessionStorage.removeItem('readbox-in-reader')
      scheduleUpload('leave')
    }
  }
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
  <Reader v-if="active" ref="reader" :record="active" :target-cfi="targetCfi" @close="backToShelf" />
  <div
    v-else
    class="library"
    @dragover.prevent
    @drop.prevent="ingest(Array.from($event.dataTransfer?.files || []))"
  >
    <header class="topbar">
      <div class="topinner">
        <button class="brand" aria-label="返回书房顶部" @click="windowTop">
          <BookOpen :size="25" />
          <strong>ReadBox</strong>
        </button>
        <nav aria-label="书房导航">
          <button class="quiet" @click="jumpToTrend">足迹</button>
          <button class="quiet" @click="collection?.scrollIntoView()">书架</button>
        </nav>
        <button class="icon" aria-label="进度同步" title="进度同步" @click="showDialog(undefined, true)"><Cloud /></button>
        <button v-if="desktop" class="icon" :disabled="busy" aria-label="桌面设置" @click="showDialog()"><Settings2 /></button>
      </div>
    </header>
    <main class="shelf">
      <div class="heading">
        <h1 id="ready">我的书房</h1>
      </div>
      <input ref="picker" type="file" multiple accept=".epub,application/epub+zip" hidden @change="choose" />
      <p v-if="notice" role="status" class="notice">
        {{ notice }}
        <button class="icon" aria-label="关闭提示" @click="notice = ''"><X /></button>
      </p>
      <div class="shelf-bento">
        <div v-if="loaded" class="feature-frame"><section v-tilt class="feature">
          <div class="feature-copy">
            <span class="kicker">
              <BookOpen :size="15" />
              {{ featured ? (featured.lastRead ? '继续阅读' : '最近加入') : '内置试读' }}
            </span>
            <h2><MarqueeTitle :text="featured?.title || '书页之间'" /></h2>
            <p>{{ featured ? featured.author : '三篇关于阅读的短随笔' }}</p>
            <small v-if="featured?.lastRead">
              {{ featured.chapter }} · {{ featured.progress }}%<span v-if="featured.marks.length"> · {{ featured.marks.length }} 条书摘</span>
            </small>
            <button
              :disabled="busy"
              class="feature-action"
              @click="featured ? openReader(featured) : startSample()"
            >
              {{ featured?.lastRead ? '接着读' : '开始阅读' }}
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
        <button class="import-tile" :disabled="busy" @click="picker?.click()">
          <span class="import-art" aria-hidden="true"><FolderPlus /></span>
          <strong>{{ busy ? '正在导入…' : '导入 EPUB' }}</strong>
          <small>选择文件或拖入书房</small>
        </button>
        <ReadingTrend :goal="goal" @edit-goal="showShelfPanel('goal', $event)" />
      </div>
      <section ref="collection" class="collection" aria-label="本地书架">
        <div class="collection-head">
          <h2>
            书架
            <small>{{ books.length }} 本</small>
          </h2>
          <div v-if="!marksView" class="collection-controls">
            <div class="search">
              <Search />
              <input v-model="query" type="search" placeholder="搜索书名或作者" aria-label="搜索书名或作者" />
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
        </div>
        <div class="collection-view" role="group" aria-label="书架内容">
          <button :aria-pressed="!marksView" @click="marksView = false">图书</button>
          <button :aria-pressed="marksView" @click="marksView = true">全库书摘</button>
        </div>
        <LibraryMarks v-if="marksView" v-model="libraryMarkQuery" :books="books" @open="openReader" />
        <template v-else>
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
        <div v-if="visible.length" class="book-grid">
          <article v-for="(book, i) in visible" :id="'shelf-' + book.id" :key="book.id" class="book-card" :style="{ '--entry-delay': Math.min(i, 8) * 32 + 'ms' }">
            <button class="book-main" @click="openReader(book)">
              <BookCover :cover="book.cover" :title="book.title" />
              <span>
                <strong><MarqueeTitle :text="book.title" :focusable="false" /></strong>
                <small>{{ book.author }}</small>
                <small>{{ readingState(book) === '正在阅读' ? '已读 ' + book.progress + '%' : readingState(book) }}</small>
              </span>
            </button>
            <div class="card-actions">
              <button class="detail-link" @click="showShelfPanel('details', ($event.currentTarget as HTMLElement).closest('article')!, book)"><Info />书籍详情</button>
              <button
                class="icon"
                :aria-label="book.favorite ? '取消收藏' : '收藏'"
                :aria-pressed="book.favorite"
                @click="toggleFavorite(book)"
              >
                <Heart />
              </button>
              <button class="icon" aria-label="移除书籍" @click="showDialog(book)"><Trash2 /></button>
            </div>
          </article>
        </div>
        <div v-else-if="loaded" class="empty">
          <LibraryBig />
          <p>{{ books.length ? '没有符合条件的书籍' : '书架还是空的' }}</p>
          <small v-if="!books.length">导入的图书会出现在这里。</small>
        </div>
        </template>
      </section>
    </main>
    <dialog ref="modal" :class="{ 'settings-dialog': !deleting }" :aria-label="deleting ? '移除书籍' : syncSettings ? '进度同步' : '桌面设置'" @close="syncSettings = false">
      <template v-if="deleting">
        <h2>移除《{{ deleting.title }}》？</h2>
        <p>这会一并移除本机的阅读进度、书签和笔记。</p>
        <button class="danger" @click="erase">确认移除</button>
      </template>
      <template v-else>
        <header class="panel-heading">
          <h2>{{ syncSettings ? '进度同步' : '桌面设置' }}</h2>
          <button class="icon" aria-label="关闭" @click="modal?.close()"><X /></button>
        </header>
        <SyncSettings v-if="syncSettings" />
        <DisplaySettings v-else />
      </template>
      <button v-if="deleting" @click="modal?.close()">取消</button>
    </dialog>
    <ShelfPanel v-if="panel" ref="shelfPanel" :source="source" :title="panel === 'goal' ? '每日阅读目标' : '书籍详情'" @dismiss="dismissPanel" @closed="afterShelfPanel">
      <form v-if="panel === 'goal'" data-reveal class="goal-form" @submit.prevent="saveGoal">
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
          <button class="primary" @click="openReader(detail)">{{ detail.lastRead ? '接着读' : '开始阅读' }}<ArrowRight /></button>
          <button :disabled="savingState" @click="toggleFinished(detail)">{{ readingState(detail) === '已读完' ? '取消读完标记' : '标记为已读完' }}</button>
          <p v-if="stateError" role="alert">{{ stateError }}</p>
        </div>
      </template>
    </ShelfPanel>
  </div>
</template>
