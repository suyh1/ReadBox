<script setup lang="ts">
import type { Mark } from '../reader/library'
import type { Notebook } from '../reader/notebook'
const props = defineProps<{ nb: Notebook; marks: Mark[]; android: boolean }>()
const emit = defineEmits<{ jump: [cfi: string] }>()
function reset() {
  props.nb.kind = '全部'
  props.nb.query = ''
  props.nb.currentChapter = false
}
</script>
<template>
  <section class="notebook">
    <div v-if="nb.drafts.length" class="drafts">
      <strong>本机草稿 · {{ nb.drafts.length }}</strong>
      <button v-for="d in nb.drafts" :key="d.passage.cfi + d.base?.revision" @click="nb.edit(d.passage,d.base)">
        继续编辑 · {{ (d.text || d.passage.quote).slice(0, 36) }}
      </button>
    </div>
    <div v-if="nb.feedback || nb.error" role="status" class="note-feedback">
      {{ nb.error || nb.feedback }}
      <button v-if="nb.undoInfo" :disabled="nb.saving" @click="nb.undo">撤销</button>
    </div>
    <p v-if="!marks.length">还没有书摘。选中正文后可划线或写笔记，点顶栏书签可标记当前页。</p>
    <template v-else>
      <input v-model="nb.query" class="mark-search" type="search" aria-label="搜索本书书摘" placeholder="摘录、笔记或章节" />
      <div class="mark-filters" role="group" aria-label="书摘类型">
        <button v-for="(items,kind) in nb.filters" :key="kind" :aria-label="kind"
          :aria-pressed="nb.kind === kind" @click="nb.kind = kind">{{ kind }} {{ items.length }}</button>
      </div>
      <label class="chapter-only"><input type="checkbox" v-model="nb.currentChapter" />仅看当前章节</label>
      <div class="notes-order">
        <small role="status">匹配 {{ nb.visible.length }} / {{ marks.length }} 条</small>
        <select v-model="nb.order" aria-label="书摘排序"><option>原文顺序</option><option>最近修改</option></select>
      </div>
      <p v-if="!nb.visible.length">没有符合条件的书摘。<button @click="reset">清除筛选</button></p>
      <article v-for="m in nb.visible.slice(0,nb.limit)" :key="m.revision" class="mark">
        <small>{{ m.kind === 'bookmark' ? '书签' : '划线' }} · {{ m.chapter }}</small>
        <small v-if="nb.order === '最近修改'">{{ m.createdAt ? new Date(m.createdAt).toLocaleString() : '修改时间未知' }}</small>
        <small v-if="nb.conflicts.has(m.kind + m.cfi)" class="has-conflict">此处有多个版本</small>
        <p v-if="m.quote" class="quoted">{{ m.quote }}</p>
        <template v-if="m.note"><small>我的笔记</small><p>{{ m.note }}</p></template>
        <div class="row-actions">
          <button @click="emit('jump',m.cfi)">回到原文</button>
          <button v-if="nb.conflicts.has(m.kind + m.cfi)" @click="nb.review(m)">对比版本</button>
          <template v-else>
            <button v-if="m.kind === 'highlight'" @click="nb.edit(m,m)">编辑笔记</button>
            <button :disabled="nb.saving" @click="nb.commit([m], [], '已移除')">移除</button>
          </template>
        </div>
      </article>
      <button v-if="nb.visible.length > nb.limit" @click="nb.limit += 50">显示更多书摘</button>
      <div class="exports">
        <button v-if="nb.visible.length && nb.visible.length !== marks.length" @click="nb.exportNotes(nb.visible, android ? 'copy' : 'download')">
          {{ android ? '复制' : '导出' }}筛选结果 · {{ nb.visible.length }} 条
        </button>
        <button @click="nb.exportNotes(marks, android ? 'copy' : 'download')">
          {{ android ? '复制全部书摘 Markdown' : '导出全部书摘 Markdown' }} · {{ marks.length }} 条
        </button>
        <button v-if="nb.visible.length" @click="nb.exportNotes(nb.visible,'preview')">预览并复制当前结果</button>
      </div>
    </template>
  </section>
</template>
<style scoped>
.notebook { min-width: 0; line-height: 1.55; overflow-wrap: anywhere; }
.chapter-only { display: flex; align-items: center; gap: 5px; min-height: var(--hit-size); margin: 0; font-size: var(--ui-meta); }
.chapter-only input { width: var(--icon-size); height: var(--icon-size); margin: 0; }
.drafts, .exports { display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; margin: 8px 0; }
.drafts button, .exports button { margin: 0; }
.note-feedback, .notes-order { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.note-feedback, .drafts { background: var(--soft); border-radius: var(--control-radius); padding: 7px 9px; font-size: var(--ui-meta); }
.notes-order select { font-size: var(--ui-meta); max-width: 100%; }
.mark small { color: var(--muted); }
.mark .has-conflict { color: var(--danger); font-weight: 600; }
.mark p { white-space: pre-wrap; margin: 5px 0 8px; user-select: text; }
.mark .quoted { border-left: 2px solid var(--selection); padding-left: 8px; color: var(--muted); }
.row-actions { display: flex; flex-wrap: wrap; gap: 4px; }
.row-actions button { flex: 1 0 auto; margin: 0; padding: 3px 6px; font-size: var(--ui-meta); }
.row-actions button:first-child { color: var(--accent); }
.mark-filters button { padding-inline: 6px; min-height: var(--control-height); font-size: var(--ui-meta); font-variant-numeric: tabular-nums; }
</style>
