<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Search, NotebookPen, ChevronRight, X } from '@lucide/vue'
import type { ShelfBook, Mark } from '../reader/library'
import { davConfig } from '../reader/sync'

const props = defineProps<{ books: ShelfBook[] }>()
const extensionHost = window.location.protocol === 'moz-extension:'
const query = defineModel<string>({ required: true })
const limit = defineModel<number>('limit', { required: true })
const bookId = defineModel<string>('book', { required: true })
const kind = defineModel<string>('kind', { required: true })
const order = defineModel<string>('order', { required: true })
const emit = defineEmits<{ open: [book: ShelfBook, cfi: string]; import: []; sync: [from: HTMLElement]; shelf: [] }>()
const expanded = ref(new Set<string>())
const filtered = computed(() => !!(query.value.trim() || bookId.value || kind.value !== '全部'))
const sortedBooks = computed(() => [...props.books].sort((a, b) => b.lastRead - a.lastRead || b.added - a.added))
const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase()
const terms = computed(() => normalize(query.value.trim()).split(/\s+/).filter(Boolean))
const position = (b: ShelfBook, m: Mark) => b.id + m.kind + m.cfi
const variants = computed(() => {
  const map = new Map<string, Mark[]>()
  for (const b of props.books) {
    for (const m of b.marks) {
      const key = position(b, m)
      const group = map.get(key) || []
      group.push(m)
      map.set(key, group)
    }
  }
  return map
})
const matches = computed(() => {
  const rows = sortedBooks.value.flatMap(book => {
    if (bookId.value && book.id !== bookId.value) return []
    return book.marks.flatMap(mark => {
      if ((kind.value === '含笔记' && !mark.note)
        || (kind.value === '划线' && mark.kind !== 'highlight')
        || (kind.value === '书签' && mark.kind !== 'bookmark')) return []
      const hits = terms.value.length ? [
        ['笔记', mark.note], ['原文', mark.quote], ['章节', mark.chapter], ['书名', book.title], ['作者', book.author],
      ].filter(([, value]) => terms.value.some(term => normalize(value).includes(term))) : []
      if (!terms.value.every(term => hits.some(([, value]) => normalize(value).includes(term)))) return []
      const location = position(book, mark)
      const id = 'mark-' + (mark.revision ? book.id + mark.revision : location)
      const alternatives = variants.value.get(location) || []
      return [{ book, mark, location, id, alternatives, hit: hits.map(([field]) => field).join('、') }]
    })
  })
  if (order.value === '最新标注') rows.sort((a, b) => (b.mark.createdAt || 0) - (a.mark.createdAt || 0))
  return rows
})
const bookCount = computed(() => new Set(matches.value.map(m => m.book.id)).size)
function snippet(value: string, full: boolean) {
  if (full || value.length <= 96) return value
  const offset = terms.value.map(term => normalize(value).indexOf(term)).find(i => i >= 0) || 0
  const start = Math.max(0, offset - 18)
  return (start ? '…' : '') + value.slice(start, start + 96) + (start + 96 < value.length ? '…' : '')
}
function toggle(id: string) {
  if (expanded.value.has(id)) expanded.value.delete(id)
  else expanded.value.add(id)
}
function reset() {
  query.value = ''
  kind.value = '全部'
  bookId.value = ''
}
async function more() {
  const next = matches.value[limit.value]?.id
  limit.value += 50
  await nextTick()
  if (next) document.getElementById(next)?.focus()
}
watch([query, kind, bookId, order], () => { limit.value = 50; expanded.value.clear() })
</script>
<template>
  <section class="library-marks" aria-label="全库书摘">
    <label v-if="extensionHost" class="search-label" for="library-mark-search">搜索全库书摘</label>
    <div class="collection-controls">
      <div class="search"><Search />
        <input id="library-mark-search" v-model="query" type="search" enterkeyhint="search" aria-label="搜索全库书摘"
          placeholder="搜索原文、笔记、章节、书名或作者" @keydown.esc="if (!$event.isComposing) { if (query) query = ''; else ($event.target as HTMLElement).blur() }" />
        <button v-if="query" class="icon" aria-label="清空搜索" @click="query = ''"><X /></button>
      </div>
      <label class="value-picker">
        <select v-model="bookId" aria-label="限定书籍">
          <option value="">所有书籍</option>
          <option v-for="book in sortedBooks" :key="book.id" :value="book.id">{{ book.title }} ({{ book.marks.length }})</option>
        </select>
      </label>
      <label class="value-picker">
        <select v-model="order" aria-label="书摘排序"><option>按书籍</option><option>最新标注</option></select>
      </label>
    </div>
    <nav class="shelf-filters" aria-label="书摘类型">
      <button v-for="type in ['全部','书签','划线','含笔记']" :key="type" :aria-label="'筛选' + type" :aria-pressed="kind === type" @click="kind = type">{{ type }}</button>
    </nav>
    <div class="result-tools">
      <span class="results-count" role="status">本机 {{ bookCount }} 本 · 已显示 {{ Math.min(matches.length,limit) }}/{{ matches.length }} 条书摘</span>
      <button v-if="filtered && matches.length" class="text-button" @click="reset">清除筛选</button>
    </div>
    <div v-if="!matches.length" class="empty">
      <NotebookPen />
      <template v-if="filtered"><p>没有符合条件的书摘</p><button @click="reset">清除筛选</button></template>
      <template v-else>
        <p>{{ books.length ? '书库里还没有书摘' : '还没有导入书籍' }}</p>
        <small>{{ books.length ? '阅读时添加书签、划线或笔记，即可在这里回看。' : '导入同一版本的原书，才可以查看同步的书摘。' }}</small>
        <button v-if="books.length" @click="emit('shelf')">去书架</button>
        <button v-else class="primary" @click="emit('import')">导入 EPUB</button>
      </template>
    </div>
    <article v-for="{ book, mark, location, id, alternatives, hit } in matches.slice(0, limit)" :key="id" class="mark-card">
      <button :id="id" data-place :data-position="location" class="library-mark" @click="emit('open', book, mark.cfi)">
        <small>{{ book.title }} · {{ book.author }} · {{ mark.chapter }}</small>
        <strong>{{ snippet(mark.note || mark.quote || '书签', expanded.has(id)) }}</strong>
        <span v-if="mark.note && mark.quote">{{ snippet(mark.quote, expanded.has(id)) }}</span>
        <small>{{ mark.kind === 'bookmark' ? '书签' : mark.note ? '笔记' : '划线' }} · {{ mark.createdAt ? new Date(mark.createdAt).toLocaleDateString() : '时间未知' }}
          <template v-if="hit"> · 命中{{ hit }}</template>
        </small>
        <ChevronRight />
      </button>
      <template v-if="alternatives.length > 1 || mark.note.length > 96 || mark.quote.length > 96">
        <button class="text-button" :aria-expanded="expanded.has(id)" @click="toggle(id)">
          {{ expanded.has(id) ? '收起' : alternatives.length > 1 ? '对比 ' + alternatives.length + ' 个版本' : '展开全文' }}
        </button>
        <section v-if="expanded.has(id) && alternatives.length > 1" class="versions">
          <p v-for="(alternative, i) in alternatives" :key="alternative.revision">版本 {{ i + 1 }}　{{ alternative.note || alternative.quote || '书签' }}</p>
          <small>点上方书摘进入原文，在书内“书摘”中选择保留的版本。</small>
        </section>
      </template>
    </article>
    <button v-if="limit < matches.length" @click="more">显示更多书摘（余 {{ matches.length - limit }} 条）</button>
    <footer class="scope-tip">
      仅显示本机已导入书籍的书摘。{{ davConfig?.syncMarks ? '书摘同步已启用。' : '尚未启用书摘同步。' }}
      <button class="text-button" @click="emit('sync', $event.currentTarget as HTMLElement)">同步设置</button>
    </footer>
  </section>
</template>
<style scoped>
.library-marks .value-picker { max-width: 12rem; flex: 0 1 auto; }
.library-marks .value-picker select { text-overflow: ellipsis; }
.mark-card { border-bottom: 1px solid var(--line); padding-block: 2px; }
.mark-card .text-button, .scope-tip .text-button { min-height: var(--hit-size); padding-inline: 10px; font-size: var(--ui-meta); }
.versions { background: var(--soft); padding: 10px 12px; border-radius: var(--control-radius); line-height: 1.65; overflow-wrap: anywhere; }
.versions p { margin-bottom: 6px; white-space: pre-wrap; }
.scope-tip { margin-top: 14px; color: var(--muted); font-size: var(--ui-meta); line-height: 1.6; }
@media (max-width: 650px) {
  .library-marks .collection-controls { display: grid; grid-template-columns: minmax(0,1fr) auto; }
  .library-marks .search { grid-column: 1/-1; }
  .library-marks .value-picker { max-width: 100%; }
}
</style>
