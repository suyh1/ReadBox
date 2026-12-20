<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import './platform.css'

const desktop = window.readbox
const emit = defineEmits<{ dismiss: [] }>()
const settings = ref<RenderSettings>()
const pending = ref(false)
const error = ref('')
const directory = ref('')
const choosingDirectory = ref(false)
const directoryError = ref('')
const directoryInfo = ref('')
const notice = ref('')
const prompt = ref(false)
const shortcutInput = ref<HTMLInputElement>()
const draft = ref('')
const recording = ref(false)
const confirmBox = ref<HTMLElement>()

function cancelRecording() {
  recording.value = false
  draft.value = ''
  prompt.value = false
  shortcutStatus.value = ''
}
function canClose() {
  if (!recording.value || !draft.value) return true
  prompt.value = true
  void nextTick(() => confirmBox.value?.focus())
  return false
}
defineExpose({ canClose })
async function loadDirectory() {
  if (!desktop) return
  directoryError.value = ''
  try {
    directory.value = await desktop.dataDirectory()
    const { used, free } = await desktop.storageStats()
    const size = (n: number) => n >= 2 ** 30 ? (n / 2 ** 30).toFixed(1) + ' GiB' : Math.ceil(n / 2 ** 20) + ' MiB'
    directoryInfo.value = '书库与设置约占 ' + size(used) + '，磁盘可用 ' + size(free)
  } catch { directoryError.value = '无法读取目录或空间，请检查磁盘连接与访问权限。' }
}
async function showPath(copy: boolean) {
  try {
    if (copy) await navigator.clipboard.writeText(directory.value)
    else await desktop?.openDirectory()
    notice.value = copy ? '已复制目录。' : ''
  } catch { notice.value = copy ? '请选中路径手动复制。' : '无法打开此目录。' }
}
async function restart(software = false) {
  try { await desktop?.restart(software) }
  catch { error.value = '重启失败，请退出应用并重新打开。' }
}

async function migrateData() {
  if (!desktop || choosingDirectory.value) return
  choosingDirectory.value = true
  directoryError.value = ''
  try {
    await desktop.migrateData()
  } catch (e) {
    directoryError.value = e instanceof Error ? e.message.replace(/^.*?Error: /, '') : '无法迁移，请检查目录权限。'
  } finally { choosingDirectory.value = false }
}

async function update(enabled?: boolean, input?: HTMLInputElement) {
  if (!desktop) return
  pending.value = true
  error.value = ''
  try {
    settings.value =
      enabled === undefined ? await desktop.rendering() : await desktop.setHardwareAcceleration(enabled)
  } catch {
    if (input) input.checked = settings.value?.hardwareRequested ?? false
    error.value = '无法读取或保存显示设置，请重试。'
  } finally {
    pending.value = false
  }
}

const shortcut = ref('')
const shortcutStatus = ref('')
const registering = ref(false)
async function bindKey(key: string) {
  if (!desktop || registering.value) return
  registering.value = true
  try {
    const result = await desktop.setShortcut(key)
    shortcut.value = result.key
    cancelRecording()
    shortcutStatus.value = key ? '老板键已生效。' : '老板键已关闭。'
  } catch {
    shortcutStatus.value = '无法注册这个快捷键，可能已被占用。请换一个键再试。'
  } finally { registering.value = false }
}
function capture(event: KeyboardEvent) {
  if (event.key === 'Tab') return
  if (event.key === 'Escape') {
    if (recording.value) {
      event.preventDefault()
      event.stopPropagation()
      cancelRecording()
    }
    return
  }
  event.preventDefault()
  if (event.repeat || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return
  const modifiers = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super'].filter(Boolean)
  const key = event.code.replace(/^(Key|Digit)/, '')
  if (!/^(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-9]|2[0-4]))$/.test(key)) {
    shortcutStatus.value = '请选择功能键、字母、数字或空格，也可以搭配修饰键。'
    return
  }
  draft.value = [...modifiers, key].join('+')
  recording.value = true
  shortcutStatus.value = !modifiers.length && !key.startsWith('F') ?
    '单个按键会影响其他应用的输入。建议搭配 Ctrl 或 Alt。' : '按下新组合可重新录制，Esc 取消。'
}
onMounted(async () => {
  void update()
  void loadDirectory()
  try {
    const result = await desktop?.shortcut()
    shortcut.value = result?.key || ''
    if (result?.key && !result.active) shortcutStatus.value = '当前快捷键未能注册，请更换。'
  } catch { shortcutStatus.value = '无法读取老板键设置。' }
})
</script>
<template>
  <div v-if="desktop" class="display-settings">
    <section aria-labelledby="render-title">
      <h3 id="render-title">显示</h3>
      <label v-if="settings" class="setting-row">
        启用硬件加速
        <input
          type="checkbox" role="switch"
          :checked="settings.hardwareRequested"
          :disabled="pending"
          @change="update(($event.target as HTMLInputElement).checked, $event.target as HTMLInputElement)"
        />
      </label>
      <div v-if="settings" role="status" class="render-status">
        <p>{{ settings.gpuCompositing === null ? '本次绘制状态未知' : settings.gpuCompositing ? '当前使用 GPU 合成' : '当前使用软件合成' }}</p>
        <p>下次启动 · {{ settings.hardwareRequested ? '尝试硬件加速' : '使用软件绘制' }}</p>
        <p v-if="settings.forceSoftware">本次启动已强制使用软件绘制。</p>
        <p v-if="settings.restartRequired">设置已保存，下次启动时生效。</p>
        <div v-if="settings.restartRequired || settings.forceSoftware || settings.hardwareRequested" class="platform-row">
          <button v-if="settings.restartRequired || settings.forceSoftware" @click="restart()">立即重启</button>
          <button v-if="settings.hardwareRequested && !settings.forceSoftware" @click="restart(true)">仅下次使用软件绘制</button>
        </div>
      </div>
    </section>
    <section aria-labelledby="shortcut-title">
      <h3 id="shortcut-title">全局隐藏快捷键（老板键）</h3>
      <label class="setting-row">隐藏 / 恢复
        <input ref="shortcutInput" class="shortcut-input" :class="{recording}" readonly :value="draft || shortcut || '未设置'" :disabled="registering"
          aria-label="老板键快捷键" @keydown="capture" />
      </label>
      <small>再次按快捷键或重新打开 ReadBox 即可恢复窗口。快捷键在其他应用中也会生效。</small>
      <div class="platform-row">
        <template v-if="recording">
          <button class="primary" :disabled="!draft || registering" @click="bindKey(draft)">应用快捷键</button>
          <button :disabled="registering" @click="cancelRecording">取消录制</button>
        </template>
        <template v-else>
          <button :disabled="registering" @click="recording = true; shortcutInput?.focus()">录制</button>
          <button v-if="shortcut !== 'F8'" :disabled="registering" @click="recording = true; draft = 'F8'">恢复 F8</button>
          <button v-if="shortcut" :disabled="registering" @click="bindKey('')">关闭老板键</button>
        </template>
      </div>
      <div v-if="prompt" ref="confirmBox" tabindex="-1" class="platform-callout">
        <strong>放弃新快捷键？</strong>
        <div class="platform-row">
          <button @click="prompt = false; shortcutInput?.focus()">继续录制</button>
          <button @click="cancelRecording(); emit('dismiss')">放弃修改</button>
        </div>
      </div>
      <p v-if="shortcutStatus" role="status">{{ shortcutStatus }}</p>
    </section>
    <section aria-labelledby="storage-title">
      <h3 id="storage-title">数据与书籍</h3>
      <p class="data-directory">当前目录：{{ directory }}</p>
      <small v-if="directoryInfo">{{ directoryInfo }}</small>
      <small>请选择安装目录以外的父文件夹。确认后会重启，在其中创建 ReadBox 文件夹并迁移书库。</small>
      <div class="platform-row">
        <button :disabled="!directory || choosingDirectory" @click="migrateData">更改存储位置…</button>
        <button :disabled="!directory" @click="showPath(false)">打开目录</button>
        <button :disabled="!directory" @click="showPath(true)">复制路径</button>
      </div>
      <small v-if="notice" role="status">{{ notice }}</small>
      <p v-if="directoryError" role="alert">{{ directoryError }} <button @click="loadDirectory">重新检测</button></p>
    </section>
    <p v-if="error" role="alert">
      {{ error }}
      <button @click="update()">重新读取</button>
    </p>
  </div>
</template>
