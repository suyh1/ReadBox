<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue'
import { Download, FolderOpen } from '@lucide/vue'
import { listBooks, type ShelfBook } from '../reader/library'
import { inspectBackup, pack } from '../reader/backup'
import { davConfig } from '../reader/sync'
import { localDay } from '../reader/reading-time'

const emit = defineEmits<{ restored: [] }>()
const books = shallowRef<ShelfBook[]>([])
const selected = ref<string[]>([])
const preview = shallowRef<Awaited<ReturnType<typeof inspectBackup>>>()
const preferences = ref(false)
const confirmed = ref(false)
const busy = ref(false)
const message = ref('')
const report = (text: string) => { message.value = text }
async function run(job: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  try { await job() }
  catch (e) {
    report(e instanceof Error && /[\u4e00-\u9fa5]/.test(e.message) ? e.message :
      '未能完成操作。请核对 ZIP 格式、可用空间和已有书籍，重新选择后再试。')
  } finally { busy.value = false }
}
async function refresh() {
  books.value = await listBooks()
  selected.value = books.value.map(b => b.id)
}
onMounted(() => run(refresh))
function backup() {
  void run(async () => {
    const blob = await pack(selected.value, report)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = 'ReadBox-' + localDay(new Date()) + '.zip'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    report('已生成 ' + selected.value.length + ' 本书的备份。请确认 ZIP 已保存后再迁移。')
  })
}
function choose() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.zip,application/zip'
  input.onchange = () => {
    const file = input.files?.[0]
    if (file) void run(async () => {
      report('正在检查备份…')
      preview.value = await inspectBackup(file)
      preferences.value = confirmed.value = false
      report('')
    })
  }
  input.click()
}
function restore() {
  const plan = preview.value
  if (!plan || (davConfig.value?.syncMarks && !confirmed.value)) return
  void run(async () => {
    if (plan.books.length) await plan.apply(report)
    preview.value = undefined
    emit('restored')
    await refresh()
    report('已恢复 ' + plan.books.length + ' 本书，原有书籍保持不变。')
    if (preferences.value) {
      try {
        localStorage.setItem('reader-preferences', JSON.stringify(plan.preferences))
        report(message.value + '排版已恢复。')
      } catch { report(message.value + '本机排版未能更新。') }
    }
  })
}
</script>
<template>
  <div class="backup">
    <template v-if="!preview">
      <strong>备份到本地 ZIP</strong>
      <small>包含所选 EPUB、进度、收藏、已保存的书摘、本书累计时长及阅读排版。回收站、草稿、每日足迹与同步账户留在本机。备份未加密，请妥善保管。</small>
      <fieldset v-if="books.length" :disabled="busy">
        <legend>选择书籍 · {{ selected.length }} / {{ books.length }}</legend>
        <button @click="selected = selected.length === books.length ? [] : books.map(b => b.id)">{{ selected.length === books.length ? '取消全选' : '全选' }}</button>
        <div class="book-choices">
          <label v-for="b in books" :key="b.id"><input type="checkbox" v-model="selected" :value="b.id" />{{ b.title }}</label>
        </div>
      </fieldset>
      <button v-if="books.length" :disabled="busy || !selected.length" class="primary" @click="backup"><Download />导出备份</button>
      <small>每份最多 256 MiB。只恢复自己创建的备份，已有图书和回收站中的书会跳过。</small>
      <button :disabled="busy" @click="choose"><FolderOpen />选择备份文件</button>
    </template>
    <template v-else>
      <strong>恢复预览</strong>
      <p>可恢复 {{ preview.books.length }} 本 · 已有 {{ preview.duplicates }} 本 · 缺文件 {{ preview.missing }} 本</p>
      <div class="book-choices"><p v-for="b in preview.books" :key="b.id">{{ b.title }} · {{ b.marks.length }} 条书摘</p></div>
      <label><input type="checkbox" v-model="preferences" :disabled="busy" />用备份中的排版替换本机阅读设置</label>
      <label v-if="davConfig?.syncMarks"><input type="checkbox" v-model="confirmed" :disabled="busy" />我了解恢复的书摘可能同步到当前 WebDAV 账户</label>
      <button class="primary" :disabled="busy || (!preferences && !preview.books.length) || (davConfig?.syncMarks && !confirmed)" @click="restore">确认恢复</button>
      <button :disabled="busy" @click="preview = undefined; message = ''">取消</button>
    </template>
    <p role="status">{{ message }}</p>
  </div>
</template>
<style scoped>
.backup { display:grid; gap:12px; line-height:1.6; overflow-wrap:anywhere }
small { color:var(--muted) }
fieldset { padding:0; border:0; min-width:0 }
label { min-height:44px; display:flex; align-items:center; gap:10px }
input { flex:none; width:18px; height:18px }
.book-choices { max-height:22dvh; overflow:auto }
p { margin:0 }
</style>
