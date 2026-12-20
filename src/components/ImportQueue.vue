<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { FilePlus2, X } from '@lucide/vue'
import { importBook } from '../reader/epub'
import { updateBook, type ShelfBook } from '../reader/library'
import sample from '../assets/书页之间.epub?inline&url'

const props = defineProps<{ refresh: () => Promise<boolean>; books: ShelfBook[]; view: string; blocked: boolean; reading: boolean }>()
const busy = defineModel<boolean>('busy', { required: true })
const emit = defineEmits<{ open: [book: ShelfBook]; batch: [ids: string[]]; trash: [button: HTMLElement] }>()
const picker = ref<HTMLInputElement>()
const stopped = ref(false)
const message = ref('')
const hostMessage = ref('')
const external = shallowRef<File[]>([])
type Entry = { name: string; status: string; id?: string; retry?: File; trashed?: boolean }
const results = ref<Entry[]>([])
const ids = computed(() => [...new Set(results.value.flatMap(e => e.id && !e.trashed ? [e.id] : []))])
const retry = computed(() => results.value.flatMap(e => e.retry ? [e.retry] : []))
const single = computed(() => ids.value.length === 1 && props.books.find(book => book.id === ids.value[0]))
const dragging = ref(false)
const acceptsDrop = () => !props.blocked && ['home', 'shelf'].includes(props.view)

function choose(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  void ingest(files, false, true, true)
}
function clear() {
  results.value = []
  message.value = ''
}
function failure(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'QuotaExceededError') return '存储空间不足'
    if (['NotReadableError', 'NotFoundError', 'NotAllowedError'].includes(error.name)) return '无法读取文件，请检查访问权限'
    if (['AbortError','TransactionInactiveError','UnknownError'].includes(error.name)) return '本机保存失败，请重试'
  }
  return '无法解析，请选择有效的无 DRM EPUB'
}
async function ingest(files: File[], isSample = false, autoOpen = true, picked = false) {
  if (!files.length) return
  if (busy.value) {
    hostMessage.value = '正在处理上一批文件，请稍后再试。'
    return
  }
  const start = props.view
  clear()
  busy.value = true
  stopped.value = false
  let added = 0, duplicates = 0, trashed = 0
  for (const [index, file] of files.entries()) {
    if (stopped.value) break
    message.value = '正在导入 ' + (index + 1) + '/' + files.length + '　' + file.name
    try {
      const item = await importBook(file)
      const recycled = 'trashed' in item && !!item.trashed
      if (isSample && item.added) await updateBook(item.id, b => { b.sample = true })
      if (recycled) trashed++
      else if (item.added) added++
      else duplicates++
      results.value.push({ name: file.name, id: item.id, trashed: recycled, status: recycled ? '在回收站' : item.added ? '已加入' : '已在书架' })
    } catch (error) {
      results.value.push({ name: file.name, status: failure(error), retry: file })
    }
  }
  const pending = files.length - results.value.length
  if (picked && !retry.value.length && !pending) window.dispatchEvent(new Event('readbox-copied'))
  const refreshed = await props.refresh()
  message.value = [
    added && '已加入 ' + added + ' 本', duplicates && duplicates + ' 本已在书架，保留原记录',
    trashed && trashed + ' 本在回收站', retry.value.length && retry.value.length + ' 本失败',
    pending && pending + ' 本未处理',
  ].filter(Boolean).join('，')
  busy.value = false
  if (autoOpen && refreshed && files.length === 1 && single.value && !props.blocked && props.view === start) {
    const book = single.value
    if (added) clear()
    emit('open', book)
  }
}
function startSample() {
  const bytes = Uint8Array.from(atob(sample.split(',')[1]), c => c.charCodeAt(0))
  return ingest([new File([bytes], '书页之间.epub')], true)
}
function dragOver(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  dragging.value = acceptsDrop() && !busy.value
  event.dataTransfer.dropEffect = dragging.value ? 'copy' : 'none'
}
function dragLeave(event: DragEvent) {
  if (!event.relatedTarget) dragging.value = false
}
function drop(event: DragEvent) {
  dragging.value = false
  if (!event.dataTransfer?.files.length) return
  event.preventDefault()
  if (acceptsDrop()) void ingest(Array.from(event.dataTransfer.files))
}
function receive(event: Event) {
  hostMessage.value = (event as CustomEvent<{ message: string }>).detail.message
}
function importExternal() {
  const files = external.value
  external.value = []
  void ingest(files, false, !props.blocked)
}
function receiveFiles(files: File[]) {
  external.value = [...external.value, ...files]
  if (!busy.value && !props.blocked) importExternal()
}
function openedByHost(event: Event) {
  receiveFiles((event as CustomEvent<{ files: File[] }>).detail.files)
}
let stop: (() => void) | undefined
onMounted(() => {
  window.addEventListener('dragover', dragOver)
  window.addEventListener('dragleave', dragLeave)
  window.addEventListener('drop', drop)
  window.addEventListener('readbox-import', receive)
  window.addEventListener('readbox-files', openedByHost)
  stop = window.readbox?.onOpenFiles?.(receiveFiles)
})
onUnmounted(() => {
  stop?.()
  window.removeEventListener('dragover', dragOver)
  window.removeEventListener('dragleave', dragLeave)
  window.removeEventListener('drop', drop)
  window.removeEventListener('readbox-import', receive)
  window.removeEventListener('readbox-files', openedByHost)
})
defineExpose({ pick: () => picker.value?.click(), startSample })
</script>
<template>
  <input ref="picker" type="file" multiple accept=".epub,application/epub+zip" hidden @change="choose" />
  <div v-if="dragging" class="drop-outline"><FilePlus2 />松开以导入 EPUB<small>单本直接打开，多本加入书架</small></div>
  <aside v-if="external.length || !reading && (hostMessage || message)" class="imports" aria-label="导入任务">
    <div v-if="external.length" class="notice" role="status">
      收到 {{ external.length }} 个文件
      <button :disabled="busy" @click="importExternal">加入书架</button><button @click="external = []">取消</button>
    </div>
    <div v-if="hostMessage" class="notice" role="status">
      {{ hostMessage }}<button class="icon" aria-label="关闭文件提示" @click="hostMessage = ''"><X /></button>
    </div>
    <div v-if="busy" class="notice" role="status">
      {{ message }}<button :disabled="stopped" @click="stopped = true">{{ stopped ? '正在停止…' : '处理完这本后停止' }}</button>
    </div>
    <div v-else-if="message && !reading" class="notice">
      <details :open="!!retry.length">
        <summary>{{ message }}</summary>
        <ul><li v-for="(row, i) in results" :key="i">{{ row.name }} · {{ row.status }}</li></ul>
      </details>
      <button v-if="retry.length" @click="ingest(retry, false, false)">重试失败项</button>
      <button v-if="results.some(e => e.trashed)" @click="emit('trash', $event.currentTarget as HTMLElement)">查看回收站</button>
      <button v-if="single" @click="emit('open', single)">打开</button>
      <button v-if="ids.length" @click="emit('batch', ids)">查看本批次</button>
      <button class="icon" aria-label="关闭导入结果" @click="clear"><X /></button>
    </div>
  </aside>
</template>
<style scoped>
.imports {
  --toast-edge: 14px;
  position: fixed;
  z-index: 9;
  bottom: max(var(--toast-edge), env(safe-area-inset-bottom));
  right: max(var(--toast-edge), env(safe-area-inset-right));
  width: min(444px, 100% - 2 * var(--toast-edge) - env(safe-area-inset-right) - env(safe-area-inset-left));
  max-height: 55dvh;
  overflow-y: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: 0 4px 18px #14193220;
}
@media (max-width: 740px) {
  .imports { --toast-edge: 10px; bottom: calc(74px + var(--dock-bottom, 14px)); }
}
.drop-outline {
  position: fixed;
  z-index: 10;
  inset: 14px;
  display: grid;
  gap: 8px;
  place-items: center;
  align-content: center;
  pointer-events: none;
  border-radius: 14px;
  border: 2px dashed var(--accent);
  background: var(--glass);
  color: var(--accent);
  font-size: var(--ui-lead);
  font-weight: 600;
}
.drop-outline svg { width: 32px; height: 32px; }
.drop-outline small { font-weight: 400; }
.notice {
  flex-wrap: wrap;
  justify-content: flex-start;
  gap: 4px 6px;
  margin: 0;
  padding: 7px 10px;
  border-radius: 0;
  background: var(--panel);
  line-height: 1.5;
}
.notice + .notice { border-top: 1px solid var(--line); }
.notice .icon { margin-inline-start: auto; color: var(--muted); }
.notice details { min-width: 0; flex: 1 1 9rem; }
.notice details[open] { flex-basis: 100%; }
.notice summary { cursor: pointer; padding-block: 6px; min-height: var(--hit-size); align-content: center; }
.notice ul { max-height: 10rem; overflow-y: auto; margin: 4px 0; padding-inline-start: 16px; font-size: var(--ui-meta); color: var(--muted); line-height: 1.7; }
@media (pointer: coarse) {
  .notice { row-gap: 8px; }
  .notice button:not(.icon) { position: relative; }
  .notice button:not(.icon)::after {
    content: '';
    position: absolute;
    inset: calc((var(--control-height) - var(--hit-size)) / 2) 0;
  }
}
</style>
