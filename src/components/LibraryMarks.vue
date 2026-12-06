<script setup lang="ts">
import { computed, watch } from 'vue'
import { Search, NotebookPen, ChevronRight } from '@lucide/vue'
import type { ShelfBook } from '../reader/library'

const props = defineProps<{ books: ShelfBook[] }>()
const query = defineModel<string>({ required: true })
defineEmits<{ open: [book: ShelfBook, cfi: string] }>()
const limit = defineModel<number>('limit', { required: true })
const matches = computed(() => {
  const term = query.value.trim().toLocaleLowerCase()
  const books = [...props.books].sort((a, b) => b.lastRead - a.lastRead || b.added - a.added)
  return books.flatMap(book => {
    const all = !term || [book.title, book.author].some(text => text.toLocaleLowerCase().includes(term))
    return book.marks.filter(mark => all || [mark.quote, mark.note, mark.chapter].some(text => text.toLocaleLowerCase().includes(term)))
      .map(mark => ({ book, mark }))
  })
})
watch(query, () => { limit.value = 50 })
</script>
<template>
  <section class="library-marks" aria-label="全库书摘">
    <label class="search-label" for="library-mark-search">搜索全库书摘</label>
    <div class="search"><Search />
    <input id="library-mark-search" v-model="query" type="search" enterkeyhint="search" placeholder="摘录、笔记、章节、书名或作者" /></div>
    <p v-if="matches.length" class="results-count" role="status">{{ matches.length }} 条书摘</p>
    <div v-else class="empty"><NotebookPen /><p>{{ query.trim() ? '没有符合条件的书摘' : '书库里还没有书摘' }}</p>
      <button v-if="query.trim()" @click="query = ''">清除搜索</button><small v-else>阅读时添加书签、划线或笔记，即可在这里回看。</small>
    </div>
    <button v-for="{ book, mark } in matches.slice(0, limit)" :key="book.id + (mark.revision || mark.kind + mark.cfi)"
      :id="'mark-' + book.id + (mark.revision || mark.kind + mark.cfi)" data-place class="library-mark" @click="$emit('open', book, mark.cfi)">
      <strong>{{ mark.note || mark.quote || '书签' }}</strong>
      <span v-if="mark.note && mark.quote">{{ mark.quote }}</span>
      <small>{{ book.title }} · {{ book.author }} · {{ mark.chapter }}</small><ChevronRight />
    </button>
    <button v-if="limit < matches.length" @click="limit += 50">显示更多书摘</button>
  </section>
</template>
