<script setup lang="ts">
import type { Notebook } from '../reader/notebook'
defineProps<{ nb: Notebook; panel: string; quote?: string }>()
const emit = defineEmits<{ list: [] }>()
</script>
<template>
  <div v-if="panel === '写笔记'" class="note-form">
    <details v-if="quote && quote.length > 90">
      <summary>展开原文 · {{ quote.slice(0,46) }}…</summary>
      <blockquote>{{ quote }}</blockquote>
    </details>
    <blockquote v-else>{{ quote }}</blockquote>
    <p v-if="nb.changedBase" role="alert">原笔记已被修改或移除。保存会创建独立版本，保留其他设备的修改。</p>
    <label>我的笔记
      <textarea rows="6" :value="nb.note" :disabled="nb.saving" placeholder="记下此刻的想法"
        @input="nb.input(($event.target as HTMLTextAreaElement).value)"
        @keydown.ctrl.enter.prevent="nb.save(true)" @keydown.meta.enter.prevent="nb.save(true)"></textarea>
    </label>
    <small role="status">{{ nb.draftWarning || (nb.draftSaved ? '草稿已保存在本机，可从本书书摘继续编辑。' : '关闭时保留本机草稿，保存后才会加入书摘。') }}</small>
    <p v-if="nb.error" role="alert">{{ nb.error }}</p>
    <p v-if="nb.editingNote && !nb.note">保存后将清除笔记文字，仅保留划线。</p>
    <button class="primary save-note" :disabled="nb.saving" @click="nb.save(true)">{{ nb.saving ? '保存中…' : '保存笔记' }}</button>
    <button v-if="nb.draftSaved" :disabled="nb.saving" @click="nb.discard">放弃草稿</button>
  </div>
  <div v-else-if="panel === '对比版本'" class="note-form">
    <blockquote>{{ nb.comparison[0]?.quote || nb.comparison[0]?.chapter }}</blockquote>
    <p>共 {{ nb.comparison.length }} 个版本，包含筛选隐藏的内容。关闭面板会保留所有版本。</p>
    <template v-if="!nb.comparisonChanged">
      <label v-for="(m,i) in nb.comparison" :key="m.revision" class="variant">
        <input type="radio" v-model="nb.chosen" :value="i" :disabled="nb.saving" />仅保留版本 {{ i + 1 }}
        <span>{{ m.note || '无附注' }}</span>
      </label>
      <template v-if="nb.comparison[0]?.kind === 'highlight'">
        <label class="variant"><input type="radio" :value="-2" v-model="nb.chosen" :disabled="nb.saving" />合并文字</label>
        <textarea v-if="nb.chosen === -2" aria-label="合并后的笔记" rows="6" v-model="nb.mergedText" :disabled="nb.saving"></textarea>
      </template>
      <p v-if="nb.chosen !== -1">{{ nb.chosen === -2 ? '原版本将以合并结果替换。' : '将移除其余 ' + (nb.comparison.length - 1) + ' 个版本。' }}保存后可在书摘中撤销。</p>
      <button class="primary" :disabled="nb.chosen === -1 || nb.saving" @click="nb.resolve">确认处理</button>
    </template>
    <p v-else role="alert">版本已更新，请返回书摘重新核对。</p>
    <p v-if="nb.error" role="alert">{{ nb.error }}</p>
    <button :disabled="nb.saving" @click="emit('list')">暂时都保留</button>
  </div>
  <div v-else-if="panel === '复制文字'" class="note-form">
    <label>选中文字即可手动复制
      <textarea ref="source" readonly rows="8" :value="nb.copyText" @focus="($event.target as HTMLTextAreaElement).select()"></textarea>
    </label>
    <button @click="($refs.source as HTMLTextAreaElement).select()">全选文字</button>
    <button @click="emit('list')">返回书摘</button>
  </div>
  <div v-else-if="panel === '查看划线' && nb.active" class="note-form">
    <blockquote>{{ nb.active.quote }}</blockquote><p>{{ nb.active.note }}</p>
    <button @click="nb.edit(nb.active,nb.active)">编辑笔记</button>
    <button @click="nb.copy(nb.active.quote)">复制原文</button>
    <button :disabled="nb.saving" @click="nb.commit([nb.active],[],'已移除').then(ok => ok && emit('list'))">移除划线与笔记</button>
    <p role="status">{{ nb.error || nb.feedback }}</p>
  </div>
</template>
<style scoped>
.note-form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; overflow-wrap: anywhere; line-height: 1.55; }
.save-note { position: sticky; bottom: 0; }
.note-form summary { cursor: pointer; color: var(--muted); min-height: var(--hit-size); font-size: var(--ui-meta); }
.note-form label, .note-form button, .note-form p, .note-form blockquote { margin: 0; }
.note-form p, .note-form blockquote { white-space: pre-wrap; user-select: text; }
.note-form blockquote { max-height: 22dvh; overflow: auto; color: var(--muted); }
.note-form textarea { display: block; margin-top: 4px; line-height: 1.6; min-height: 6em; font-size: var(--ui-text); }
.note-form [role=alert] { color: var(--danger); }
.variant {
  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 7px; min-height: var(--hit-size);
  border: 1px solid var(--line); border-radius: var(--control-radius); padding: 7px 9px; cursor: pointer;
}
.variant:has(:checked) { border-color: var(--accent); background: var(--soft); }
.variant input { margin: 0; }
.variant span { grid-column: 2; white-space: pre-wrap; color: var(--muted); }
</style>
