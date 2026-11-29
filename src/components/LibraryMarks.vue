<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ShelfBook } from '../reader/library'

const props = defineProps<{ books: ShelfBook[] }>()
const query = defineModel<string>({ required: true })
defineEmits<{ open: [book: ShelfBook, cfi: string] }>()
const limit = ref(50)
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
    <label for="library-mark-search">搜索全库书摘</label>
    <input id="library-mark-search" v-model="query" type="search" placeholder="摘录、笔记、章节、书名或作者" />
    <p class="marks-count" role="status">{{ matches.length ? matches.length + ' 条书摘' : query.trim() ? '没有符合条件的书摘' : '书库里还没有书摘' }}</p>
    <button v-for="{ book, mark } in matches.slice(0, limit)" :key="book.id + (mark.revision || mark.kind + mark.cfi)"
      class="library-mark" @click="$emit('open', book, mark.cfi)">
      <small>{{ book.title }} · {{ book.author }} · {{ mark.chapter }}</small>
      <strong>{{ mark.note || mark.quote || '书签' }}</strong>
      <span v-if="mark.note && mark.quote">{{ mark.quote }}</span>
    </button>
    <button v-if="limit < matches.length" @click="limit += 50">显示更多书摘</button>
  </section>
</template>
