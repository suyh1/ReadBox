<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue'
import { Eye, EyeOff } from '@lucide/vue'
import {
  account, conflictedTitles, connectedBefore, currentTask, davConfig, defaultConfig, differences, failures,
  historyEntries, keepLocal, lastSuccess, pendingTitles, ready, refreshSyncState, saveConfig, stopSync,
  syncNow, syncing, syncMessage, syncError, syncSummary, testConnection, useCloudPosition,
} from '../reader/sync'
import { listBooks, type ShelfBook } from '../reader/library'
import { normalizeDirectory, type Position } from '../../desktop/webdav.mjs'
import './platform.css'

const emit = defineEmits<{ dismiss: [] }>()
const books = ref<ShelfBook[]>([])
const protectedStorage = ref(false)
const confirming = ref<'disconnect' | 'discard'>()
const confirmBox = ref<HTMLElement>()
const scopeApproved = ref('')
function hide() { revealed.value = false }
onMounted(async () => {
  document.addEventListener('visibilitychange', hide)
  window.addEventListener('blur', hide)
  void refreshSyncState()
  if (window.readbox) {
    const available = await window.readbox.protectedStorage().catch(() => false)
    const untouched = !dirty.value
    protectedStorage.value = available
    if (!davConfig.value && untouched) reset()
  }
  try { books.value = await listBooks() } catch { feedback.value = '读取本机书库失败，请稍后重试。' }
})
onUnmounted(() => {
  document.removeEventListener('visibilitychange', hide)
  window.removeEventListener('blur', hide)
})

const passwordId = useId()
const modes = [
  { value: true, label: '自动同步' },
  { value: false, label: '手动同步' },
]
const rules = [
  { value: 'interval', label: '定时上传' },
  { value: 'leave', label: '离开书籍时' },
  { value: 'both', label: '两者都用' },
] as const
const form = ref({ ...defaultConfig })
const revealed = ref(false)
const saving = ref(false)
const testing = ref(false)
const feedback = ref('')
const connectionResult = ref('')
function defaults() {
  return { ...defaultConfig, sessionOnly: !protectedStorage.value, scope: connectedBefore.value ? 'none' as const : 'all' as const }
}
function reset() {
  const saved = davConfig.value || defaults()
  form.value = { ...saved, bookIds: [...(saved.bookIds || [])] }
  revealed.value = false
  confirming.value = undefined
  scopeApproved.value = ''
  connectionResult.value = ''
  feedback.value = ''
}
const dirty = computed(() => {
  const saved = davConfig.value || defaults()
  return (Object.keys(defaultConfig) as (keyof typeof defaultConfig)[])
    .some(key => JSON.stringify(form.value[key]) !== JSON.stringify(saved[key]))
})
const changed = computed(() => !davConfig.value || dirty.value)
const hostname = computed(() => davConfig.value ? URL.parse(davConfig.value.url)?.hostname : '')
const directory = computed(() => {
  try { return normalizeDirectory(form.value.url.trim()) } catch { return '' }
})
const changedTarget = computed(() => !!directory.value && (davConfig.value ?
  account(form.value) !== account(davConfig.value) : connectedBefore.value))
const scopeCount = computed(() => (form.value.scope === 'all' ? books.value :
  books.value.filter(b => form.value.scope === 'selected' && form.value.bookIds?.includes(b.id))))
watch(davConfig, reset, { immediate: true })
watch([() => form.value.url, () => form.value.username], ([url, username], [oldUrl, oldUsername]) => {
  if (!dirty.value) return
  if (username !== oldUsername || URL.parse(url)?.origin !== URL.parse(oldUrl)?.origin) {
    form.value.password = ''
    hide()
  }
  if (connectedBefore.value) {
    form.value.scope = 'none'
    form.value.bookIds = []
    scopeApproved.value = ''
  }
})
watch(() => [form.value.url, form.value.username, form.value.password], () => { connectionResult.value = '' })
watch(form, () => { feedback.value = '' }, { deep: true })
watch(syncing, active => { if (active) feedback.value = '' })
function ask(action: 'disconnect' | 'discard') {
  confirming.value = action
  void nextTick(() => confirmBox.value?.focus())
}
function canClose() {
  if (saving.value) return false
  if (!dirty.value) return true
  ask('discard')
  return false
}
defineExpose({ canClose })
async function resolvePosition(action: 'remote' | 'local' | 'previous', position: Position) {
  saving.value = true
  try {
    if (action === 'remote') await useCloudPosition(position)
    else if (action === 'previous') await keepLocal(position.id, undefined, position)
    else await keepLocal(position.id, position)
    feedback.value = '位置已更新，下次打开本书时生效。'
  } catch { feedback.value = '保存位置失败，请重试。' }
  finally { saving.value = false }
}
function approveScope() {
  scopeApproved.value = directory.value ? account(form.value) : ''
  if (form.value.scope !== 'selected') form.value.bookIds = []
}
const busy = computed(() => saving.value || testing.value || syncing.value)
async function test() {
  testing.value = true
  connectionResult.value = ''
  try {
    await testConnection(form.value)
    connectionResult.value = '连接成功，目录可读取。'
  } catch (cause) {
    connectionResult.value = syncError(cause)
  } finally {
    testing.value = false
  }
}
async function save(clear = false) {
  if (busy.value) return
  saving.value = true
  try {
    await saveConfig(clear ? null : form.value, scopeApproved.value)
    reset()
  } catch (cause) {
    feedback.value = cause instanceof Error && /请输入/.test(cause.message) ? cause.message : '保存失败，请检查本机存储。'
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <form class="sync-settings" aria-label="WebDAV 进度同步" @submit.prevent="save()">
    <section v-if="confirming" ref="confirmBox" class="platform-callout" role="alert" tabindex="-1">
      <template v-if="confirming === 'discard'">
        <strong>放弃未保存的修改？</strong>
        <div class="platform-row">
          <button type="button" @click="confirming = undefined">继续编辑</button>
          <button type="button" class="danger" @click="reset(); emit('dismiss')">放弃修改</button>
        </div>
      </template>
      <template v-else>
        <strong>断开本机连接？</strong>
        <small>本机书库和云端文件会保留。{{ pendingTitles.length }} 本待传的记录不会发往其他账户。</small>
        <div class="platform-row">
          <button type="button" @click="confirming = undefined">取消</button>
          <button v-if="pendingTitles.length" type="button" :disabled="busy" @click="confirming = undefined; syncNow()">先同步</button>
          <button type="button" :disabled="busy" class="danger" @click="save(true)">仅断开</button>
        </div>
      </template>
    </section>
    <section v-if="davConfig" class="platform-callout">
      <div class="platform-row">
        <strong>{{ hostname }} · {{ davConfig.username.slice(0, 1) }}***</strong>
        <small>{{ syncSummary }}<template v-if="lastSuccess && syncSummary !== lastSuccess"> · 上次完成 {{ lastSuccess }}</template></small>
      </div>
      <small v-if="currentTask" role="status">{{ currentTask }}</small>
      <details v-if="pendingTitles.length">
        <summary>待上传 {{ pendingTitles.length }} 本</summary>
        <p v-for="(title, i) in pendingTitles" :key="i">{{ title }}</p>
      </details>
      <div class="sync-actions">
        <button v-if="syncing" type="button" @click="stopSync">停止同步</button>
        <button v-else type="button" class="primary" :disabled="busy || changed || davConfig.scope === 'none'" @click="syncNow()">立即同步</button>
        <button v-if="failures.length && !syncing" type="button" :disabled="busy || changed" @click="syncNow(true, failures.map(f => f.id))">重试失败项</button>
      </div>
      <small v-if="changed">保存设置后可同步。</small>
      <small v-else-if="davConfig.scope === 'none'">选择要同步的书，保存后再开始传输。</small>
      <small v-else>上传待处理的进度{{ davConfig.syncMarks ? '并合并范围内的书摘' : '' }}。打开书时单独核对云端位置。</small>
      <details v-if="failures.length">
        <summary>查看 {{ failures.length }} 本失败原因</summary>
        <p v-for="item in failures" :key="item.id">{{ item.title }} · {{ item.reason }}</p>
      </details>
      <details v-if="conflictedTitles.length">
        <summary>{{ conflictedTitles.length }} 本书有多个书摘版本</summary>
        <small>各版都已保留。打开对应图书，在「书摘」中对比并选择。</small>
        <p v-for="(title, i) in conflictedTitles" :key="i">{{ title }}</p>
      </details>
      <article v-for="item in differences" :key="item.local.id">
        <strong>《{{ item.title }}》位置不同</strong>
        <p>本机 · {{ item.local.chapter }} {{ item.local.progress }}% · {{ new Date(item.local.updated).toLocaleString() }}</p>
        <p>云端 · {{ item.remote.chapter }} {{ item.remote.progress }}% · {{ new Date(item.remote.updated).toLocaleString() }}</p>
        <div class="platform-row">
          <button type="button" :disabled="busy || changed" @click="resolvePosition('local', item.remote)">保留本机</button>
          <button type="button" :disabled="busy || changed" @click="resolvePosition('remote', item.remote)">采用云端</button>
        </div>
      </article>
      <details v-if="historyEntries.length">
        <summary>恢复上次位置</summary>
        <button v-for="entry in historyEntries" :key="entry.previous.id" type="button" :disabled="busy || changed" @click="resolvePosition('previous', entry.previous)">
          恢复《{{ entry.title }}》{{ entry.previous.chapter }} · {{ entry.previous.progress }}%
        </button>
      </details>
    </section>
    <p v-if="feedback || (!changed && syncMessage) || (!davConfig && syncMessage)" class="sync-status" role="status">{{ feedback || syncMessage }}</p>
    <fieldset :disabled="!ready || saving || testing">
      <legend>WebDAV 连接</legend>
      <small>在两台设备上分别导入同一份 EPUB，再连接同一目录。原书、足迹、收藏和目标只保存在本机。</small>
      <div class="platform-row">
        <button type="button" :aria-pressed="form.url === defaultConfig.url" @click="form.url = defaultConfig.url">坚果云</button>
        <button type="button" @click="form.url = ''">其他 WebDAV</button>
      </div>
      <label>WebDAV 目录 URL
        <input v-model="form.url" type="url" required />
      </label>
      <small v-if="directory">实际目录 {{ directory }}ReadBox/</small>
      <small v-else-if="form.url" role="alert">请填写 HTTP 或 HTTPS 目录地址，不含账户、密码和查询参数。</small>
      <small v-if="directory.startsWith('http://')" role="alert">HTTP 会以明文传输应用密码和同步内容，建议改用 HTTPS。</small>
      <div class="sync-fields">
        <label>用户名<input v-model="form.username" required autocomplete="username" placeholder="账户名或邮箱" /></label>
        <div class="sync-password">
          <label :for="passwordId">应用密码</label>
          <div>
            <input :id="passwordId" v-model="form.password" :type="revealed ? 'text' : 'password'" required autocomplete="off" spellcheck="false" />
            <button type="button" class="icon" :aria-label="revealed ? '隐藏应用密码' : '显示应用密码'" @click="revealed = !revealed">
              <component :is="revealed ? EyeOff : Eye" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      <small>请使用服务商安全设置中的应用密码。</small>
      <label class="marks-opt-in"><input v-model="form.sessionOnly" type="checkbox" />仅本次使用，退出后重新登录</label>
      <small v-if="!form.sessionOnly">{{ protectedStorage ? '密码使用本机系统凭据服务保护。' : '本机无可用的系统凭据服务，密码会保存在应用本地存储。' }}</small>
      <div class="sync-test">
        <button type="button" :disabled="busy || !directory || !form.username.trim() || !form.password" @click="test">
          {{ testing ? '检测中…' : '检测连接' }}
        </button>
        <small role="status">{{ connectionResult }}</small>
      </div>
      <small v-if="connectionResult === '连接成功，目录可读取。'">写入权限和书摘版本支持将在首次上传或更新时确认。</small>
    </fieldset>
    <fieldset :disabled="saving || testing">
      <legend>同步内容</legend>
      <small v-if="changedTarget" role="status">已更换目标。请重新选择要合并的书，原账户待传记录保留在本机。</small>
      <label class="sync-setting">同步范围
        <select v-model="form.scope" @change="approveScope">
          <option value="none">仅连接，不传输数据</option>
          <option value="selected">选择书籍</option>
          <option value="all">全部书籍（含以后导入）</option>
        </select>
      </label>
      <div v-if="form.scope === 'selected'" class="sync-book-list">
        <label v-for="book in books" :key="book.id" class="marks-opt-in">
          <input v-model="form.bookIds" type="checkbox" :value="book.id" />{{ book.title }} · {{ book.progress }}%
        </label>
        <small v-if="!books.length">请先导入 EPUB。</small>
      </div>
      <small>将同步 {{ scopeCount.length }} 本书的阅读进度{{ form.syncMarks ? '和 ' + scopeCount.reduce((sum, b) => sum + b.marks.length, 0) + ' 条本机书摘' : '' }}。</small>
      <label class="marks-opt-in"><input v-model="form.syncMarks" type="checkbox" />同步书签、划线和笔记</label>
      <small>两端都需开启。会合并范围内的历史书摘和新书摘，并发编辑保留各版。关闭后云端已有文件仍会保留。</small>
    </fieldset>
    <fieldset :disabled="saving || testing">
      <legend>上传规则</legend>
      <fieldset class="sync-choice">
        <legend>上传方式</legend>
        <div class="sync-segments">
          <label v-for="mode in modes" :key="mode.label">
            <input v-model="form.auto" type="radio" name="upload-mode" :value="mode.value" />
            <span>{{ mode.label }}</span>
          </label>
        </div>
      </fieldset>
      <template v-if="form.auto">
        <fieldset class="sync-choice">
          <legend>触发规则</legend>
          <div class="sync-segments">
            <label v-for="rule in rules" :key="rule.value">
              <input v-model="form.rule" type="radio" name="upload-rule" :value="rule.value" />
              <span>{{ rule.label }}</span>
            </label>
          </div>
        </fieldset>
        <label v-if="form.rule !== 'leave'" class="sync-setting">上传间隔（秒）
          <input v-model.number="form.intervalSeconds" type="number" required min="1" max="3600" step="1" />
        </label>
      </template>
      <small>{{ !form.auto ? '点「立即同步」处理本机书库的变更。' : form.rule === 'leave' ? '返回书房时同步变更。' : form.rule === 'both' ? '有变更后按间隔上传，返回书房时也会上传。' : '从首次变更开始计时，连续翻页只上传最新位置。' }}</small>
    </fieldset>
    <div class="sync-actions platform-sticky">
      <button class="primary" :disabled="!ready || busy || !changed || !directory || !form.username.trim() || !form.password || (form.scope === 'selected' && !form.bookIds?.length)">{{ saving ? '保存中…' : '保存设置' }}</button>
      <button v-if="dirty" type="button" :disabled="saving" @click="reset">取消修改</button>
      <button v-if="davConfig && !dirty" class="quiet" type="button" :disabled="busy" @click="ask('disconnect')">断开本机连接</button>
    </div>
  </form>
</template>
