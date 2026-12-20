import { computed, ref, shallowRef, toRaw } from 'vue'
import { normalizeDirectory, probeDirectory, requestMarks, requestProgress, type DavConfig, type Position } from '../../desktop/webdav.mjs'
import { commitMarks, decodeMarks, markState, mergeMarks, sameMarks, versionedBook } from './marks'
import { getBook, listBooks, updateBook, type ShelfBook } from './library'

const storageKey = 'readbox-webdav'
export const defaultConfig: DavConfig = {
  url: 'https://dav.jianguoyun.com/dav/', username: '', password: '', auto: true, rule: 'both', intervalSeconds: 3, syncMarks: false, scope: 'all', bookIds: [], sessionOnly: false,
}
export const davConfig = shallowRef<DavConfig | null>(null)
export const syncMessage = ref('')
export const syncing = ref(false)
const desktop = window.readbox
let timer: number | undefined
let running: Promise<void> | undefined
let scanMarks = true
let target = ''
let paused = false
let cancelling = false
export const currentTask = ref('')
export const pendingTitles = ref<string[]>([])
export const lastSuccess = ref('')
export const failures = ref<{ id: string; title: string; reason: string }[]>([])
export const differences = shallowRef<{ title: string; local: Position; remote: Position }[]>([])
export const historyEntries = shallowRef<{ title: string; previous: Position }[]>([])
export const conflictedTitles = ref<string[]>([])
const sourceTargets = new WeakMap<Position, string>()
export const syncNeedsAttention = computed(() => !!(pendingTitles.value.length || failures.value.length || differences.value.length))
export const syncSummary = computed(() => {
  if (!davConfig.value) return '未连接'
  if (davConfig.value.scope === 'none') return '仅连接'
  if (syncing.value) return '同步中'
  if (failures.value.length) return failures.value.length + ' 本失败'
  if (differences.value.length) return differences.value.length + ' 本位置不同'
  return pendingTitles.value.length ? pendingTitles.value.length + ' 本待传' : lastSuccess.value || '已连接'
})
export function account(config: DavConfig) {
  return JSON.stringify([normalizeDirectory(config.url.trim()), config.username.trim()])
}
async function keyFor(config: DavConfig) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(account(config)))
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('')
}
export function canSync(config: DavConfig, id: string) {
  return config.scope === 'all' || (config.scope === 'selected' && !!config.bookIds?.includes(id))
}
function rememberLastSuccess(key: string, date?: string) {
  try {
    const id = 'readbox-last-sync-' + key
    if (date) localStorage.setItem(id, date)
    lastSuccess.value = key ? localStorage.getItem(id) || '' : ''
  } catch { lastSuccess.value = date || '' }
}
export const connectedBefore = ref(false)
export const ready = ref(false)
const sessionKey = storageKey + '-session'

const configReady = (async () => {
  try {
    connectedBefore.value = !!localStorage.getItem('readbox-had-target')
    const saved = JSON.parse(sessionStorage.getItem(sessionKey) || 'null') ??
      (desktop ? await desktop.davSettings() : JSON.parse(localStorage.getItem(storageKey) || 'null'))
    if (saved) {
      target = await keyFor(saved)
      connectedBefore.value = true
      davConfig.value = { ...defaultConfig, scope: 'none', ...saved }
      rememberLastSuccess(target)
    }
  } catch {
    syncMessage.value = '无法读取 WebDAV 设置，请重新配置。'
    connectedBefore.value = true
  } finally { ready.value = true }
})()

function connectionConfig(input: DavConfig) {
  // The settings form wraps the selected ids in a Vue proxy. IPC requires plain data.
  const value = { ...input, url: normalizeDirectory(input.url.trim()), username: input.username.trim(), bookIds: [...(input.bookIds ?? [])] }
  if (!value.username || value.username.includes(':') || !value.password) {
    throw new Error('请输入有效的用户名和应用密码。')
  }
  return value
}

export async function testConnection(input: DavConfig) {
  const value = connectionConfig(input)
  const status = await (desktop?.probeDirectory ?? probeDirectory)(value)
  if (status === 404) throw new Error('WebDAV 目录不存在，请核对地址。首次上传会创建缺少的子目录。')
  checkResponse(status)
}

export async function saveConfig(input: DavConfig | null, approvedTarget?: string) {
  await configReady
  const value = input && connectionConfig(input)
  if (value && (!Number.isInteger(value.intervalSeconds) || value.intervalSeconds < 1 || value.intervalSeconds > 3600)) {
    if (value.auto && value.rule !== 'leave') throw new Error('请输入 1 至 3600 秒的上传间隔。')
    value.intervalSeconds = davConfig.value?.intervalSeconds ?? defaultConfig.intervalSeconds
  }
  const nextKey = value ? await keyFor(value) : ''
  if (value && nextKey !== target && connectedBefore.value && approvedTarget !== account(value)) {
    value.scope = 'none'
    value.bookIds = []
  }
  if (value && value.scope === 'selected' && !value.bookIds?.length) value.scope = 'none'
  if (value) {
    localStorage.setItem('readbox-had-target', '1')
    connectedBefore.value = true
    value.bookIds = value.scope === 'selected' ? [...new Set(value.bookIds)] : []
  }
  const prior = davConfig.value
  const persistent = value?.sessionOnly ? null : value
  if (desktop) await desktop.saveDavSettings(persistent)
  else if (persistent) localStorage.setItem(storageKey, JSON.stringify(persistent))
  else localStorage.removeItem(storageKey)
  if (value?.sessionOnly) sessionStorage.setItem(sessionKey, JSON.stringify(value))
  else sessionStorage.removeItem(sessionKey)
  const changedTarget = target !== nextKey
  target = nextKey
  davConfig.value = value
  if (changedTarget) {
    differences.value = []
    conflictedTitles.value = []
    pendingTitles.value = []
    historyEntries.value = []
    rememberLastSuccess(target)
  }
  failures.value = []
  paused = false
  scanMarks = true
  clearTimeout(timer)
  timer = undefined
  syncMessage.value = value ? '同步设置已保存。' : '已清除本机同步配置。'
  // Seed only the newly authorised scope. Do not move or consume another
  // account's outbox, including when the same EPUB belongs to both accounts.
  if (value && value.scope !== 'none' && approvedTarget === account(value)) {
    try {
      for (const book of await listBooks()) {
        if (!canSync(value, book.id) || (!changedTarget && prior && canSync(prior, book.id))) continue
        await updateBook(book.id, b => {
          if (davConfig.value !== value || b.trashedAt) return
          const state = ((b.syncPositions ??= {})[nextKey] ??= {})
          if (!state.pending && !state.known && b.cfi) state.pending = localPosition(b)
        })
      }
    } catch { syncMessage.value = '设置已保存，部分进度未加入队列。请重试选择同步范围。' }
  }
  if (value) differences.value = differences.value.filter(d => canSync(value, d.local.id))
  scheduleUpload()
}

function checkResponse(status: number) {
  if (status >= 200 && status < 300) return
  if (status === 401) throw new Error('WebDAV 拒绝访问（HTTP 401），请核对用户名和第三方应用密码。')
  if (status === 403) throw new Error('WebDAV 拒绝访问（HTTP 403），请检查账户对该目录的操作权限。')
  if (status === 409) throw new Error('WebDAV 目录冲突（HTTP 409），请检查 ReadBox 路径是否被同名文件占用，以及目录的写入权限。')
  if (status === 429) throw new Error('WebDAV 请求过于频繁，请稍后重试。')
  throw new Error('WebDAV 返回 HTTP ' + status)
}
const request = desktop?.requestProgress ?? requestProgress
async function download(config: DavConfig, id: string) {
  const response = await request(config, id)
  if (response.status === 404) return { ...response, position: null }
  checkResponse(response.status)
  let position: Position
  try {
    position = JSON.parse(response.body)
    if (position.id !== id || typeof position.cfi !== 'string' || !/^epubcfi\(.+\)$/.test(position.cfi) ||
        typeof position.chapter !== 'string' || !Number.isFinite(position.progress) ||
        position.progress < 0 || position.progress > 100 || !Number.isSafeInteger(position.updated) ||
        position.updated <= 0) throw new Error()
  } catch {
    throw new Error('云端进度文件无效。')
  }
  sourceTargets.set(position, target)
  return { ...response, position }
}

// Each account owns its pending and acknowledged positions. The compatibility
// field describes the last local movement only and is never a shared outbox.
export function queuePosition(book: ShelfBook, position: Position) {
  book.pendingPosition = position
  const key = davConfig.value && canSync(davConfig.value, book.id) ? target : 'local'
  const state = ((book.syncPositions ??= {})[key] ??= {})
  state.pending = position
}
function localPosition(book: ShelfBook): Position | undefined {
  if (!book.cfi) return
  return { id: book.id, cfi: book.cfi, chapter: book.chapter, progress: book.progress, updated: book.lastRead || Date.now() }
}
function pendingFor(book: ShelfBook, key: string) {
  const state = book.syncPositions?.[key]
  if (state) return state.pending
  return book.syncPositions?.local?.pending ?? (book.syncPositions ? undefined : book.pendingPosition)
}
function recordDifference(title: string, local: Position, remote: Position) {
  differences.value = [...differences.value.filter(d => d.local.id !== local.id), { title, local, remote }]
}
async function uploadPosition(config: DavConfig, book: ShelfBook, local: Position) {
  const key = target
  const remote = await download(config, local.id)
  if (davConfig.value !== config || cancelling) return false
  const known = book.syncPositions?.[key]?.known
  const other = remote.position
  if (other && other.cfi !== local.cfi && (!known || known.updated !== other.updated || known.cfi !== other.cfi)) {
    recordDifference(book.title, local, other)
    return false
  }
  const uploaded = !other || other.cfi !== local.cfi
  if (uploaded) {
    const etag = remote.etag?.startsWith('W/') ? null : remote.etag
    if (other && !etag && !remote.modified) throw new Error('服务器未提供进度版本，无法安全更新。')
    const position = { ...local, updated: Math.max(local.updated, (other?.updated ?? 0) + 1) }
    const response = await request(config, local.id, { position, etag, modified: remote.modified })
    if (response.status === 412) throw new Error('另一台设备刚更新了进度，请重试。')
    checkResponse(response.status)
    local = position
  }
  await updateBook(local.id, b => {
    if (davConfig.value !== config) return
    const pending = pendingFor(b, key)
    const state = ((b.syncPositions ??= {})[key] ??= {})
    if (pending?.cfi === local.cfi && pending.updated <= local.updated) {
      delete state.pending
      if (b.pendingPosition?.cfi === pending.cfi && b.pendingPosition.updated === pending.updated) delete b.pendingPosition
      if (b.syncPositions.local?.pending?.cfi === pending.cfi && b.syncPositions.local.pending.updated === pending.updated) delete b.syncPositions.local
    }
    if (state.known && state.known.cfi !== local.cfi) state.previous = state.known
    state.known = uploaded ? local : other!
  })
  differences.value = differences.value.filter(d => d.local.id !== book.id)
  return uploaded
}

export async function useCloudPosition(remote: Position) {
  const config = davConfig.value
  remote = toRaw(remote)
  if (!config || !canSync(config, remote.id) || sourceTargets.get(remote) !== target) {
    throw new Error('同步目录已变更，请重新核对云端进度。')
  }
  const key = target
  await updateBook(remote.id, b => {
    if (davConfig.value !== config) return
    const state = ((b.syncPositions ??= {})[key] ??= {})
    state.previous = state.pending || localPosition(b)
    state.known = remote
    delete state.pending
    delete b.pendingPosition
    delete b.syncPositions.local
    Object.assign(b, { cfi: remote.cfi, chapter: remote.chapter, progress: remote.progress, lastRead: Date.now() })
  })
  differences.value = differences.value.filter(d => d.local.id !== remote.id)
  void refreshSyncState()
}
export async function keepLocal(id: string, remote?: Position, restore?: Position) {
  const config = davConfig.value
  if (!config || !canSync(config, id)) return
  await updateBook(id, b => {
    if (davConfig.value !== config) return
    const state = ((b.syncPositions ??= {})[target] ??= {})
    const current = localPosition(b)
    const selected = restore || state.pending || current
    if (!selected) return
    state.previous = restore ? current : remote
    if (remote) state.known = remote
    queuePosition(b, { ...selected, updated: Date.now() })
    Object.assign(b, { cfi: selected.cfi, chapter: selected.chapter, progress: selected.progress })
  })
  differences.value = differences.value.filter(d => d.local.id !== id)
  scheduleUpload()
}
export async function openingPosition(id: string, pending?: Position, onDifference?: (remote: Position) => void,
  onError?: (cause: unknown) => void): Promise<Position | null> {
  await configReady
  const config = davConfig.value
  if (!config || !canSync(config, id)) return null
  const book = await getBook(id)
  if (!book || davConfig.value !== config) return null
  const local = pendingFor(book, target) ?? (!book.syncPositions ? pending : undefined) ?? localPosition(book)
  const check = async () => {
    const remote = (await download(config, id)).position
    if (!remote || davConfig.value !== config) return null
    if (local && remote.cfi !== local.cfi) {
      const known = book.syncPositions?.[target]?.known
      if (known?.updated !== remote.updated || known.cfi !== remote.cfi) {
        recordDifference(book.title, local, remote)
        onDifference?.(remote)
      }
      return local
    }
    await updateBook(id, b => {
      if (davConfig.value !== config) return
      const state = ((b.syncPositions ??= {})[target] ??= {})
      state.known = remote
    })
    return remote
  }
  if (local && onDifference) {
    void check().catch(error => { if (davConfig.value === config) onError?.(error) })
    return local
  }
  return (await check()) ?? local ?? null
}

const marksRequest = desktop?.requestMarks ?? requestMarks
async function exchangeMarks(config: DavConfig, id: string, upload: boolean) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await marksRequest(config, id)
    if (davConfig.value !== config) return
    if (response.status !== 404) checkResponse(response.status)
    const remote = response.status === 404 ? { marks: [], removed: [] } : decodeMarks(response.body, id)
    const local = await versionedBook(id)
    if (!local || davConfig.value !== config) return
    const merged = mergeMarks(markState(local), remote)
    let confirmed = remote
    if (upload && !cancelling && !sameMarks(merged, remote)) {
      const etag = response.etag
      if (response.status !== 404 && (!etag || !/^"[^"]*"$/.test(etag))) {
        throw new Error('服务器未提供书摘的强 ETag，无法安全更新。')
      }
      const result = await marksRequest(config, id, { document: { version: 1, id, ...merged }, etag })
      if (result.status === 412) continue
      checkResponse(result.status)
      confirmed = merged
    }
    const pending = !sameMarks(merged, confirmed)
    if (!sameMarks(markState(local), merged) || !!local.pendingMarks !== pending) {
      await commitMarks(id, merged, confirmed, () => davConfig.value === config)
    }
    if (pending && !upload) scheduleUpload()
    return
  }
  throw new Error('另一台设备正在更新书摘，本机变更已保留，请稍后同步。')
}

export async function openingMarks(id: string) {
  await configReady
  const config = davConfig.value
  if (config?.syncMarks && canSync(config, id)) await exchangeMarks(config, id, false)
}

let refreshRun = 0
export async function refreshSyncState() {
  const run = ++refreshRun
  const config = davConfig.value
  if (!config) return
  try {
    const books = (await listBooks()).filter(b => !b.trashedAt && canSync(config, b.id))
    if (run !== refreshRun || davConfig.value !== config) return
    conflictedTitles.value = config.syncMarks ? books.filter(book => {
      const seen = new Set<string>()
      return book.marks.some(mark => {
        const key = mark.kind + mark.cfi
        if (seen.has(key)) return true
        seen.add(key)
        return false
      })
    }).map(book => book.title) : []
    pendingTitles.value = books.filter(b => pendingFor(b, target) || (config.syncMarks && b.pendingMarks)).map(b => b.title)
    historyEntries.value = books.flatMap(b => {
      const previous = b.syncPositions?.[target]?.previous
      return previous && previous.cfi !== b.cfi ? [{ title: b.title, previous }] : []
    })
  } catch { syncMessage.value = '无法读取待同步书籍，请检查本机存储。' }
}
export function stopSync() {
  cancelling = true
  paused = true
  clearTimeout(timer)
  timer = undefined
  currentTask.value = '完成当前请求后停止…'
}
async function uploadPending(config: DavConfig, manual: boolean, retryIds?: string[]) {
  let count = 0, checked = 0, merged = 0, done = 0
  const allMarks = manual || scanMarks
  const books = (await listBooks()).filter(book => !book.trashedAt && canSync(config, book.id) &&
    (!retryIds || retryIds.includes(book.id)) &&
    (pendingFor(book, target) || (config.syncMarks && (allMarks || book.pendingMarks))))
  if (!books.length && !manual) return
  failures.value = failures.value.filter(item => !books.some(book => book.id === item.id))
  for (const book of books) {
    if (davConfig.value !== config || cancelling) break
    currentTask.value = (done + 1) + ' / ' + books.length + ' · ' + book.title
    const pending = pendingFor(book, target)
    try {
      if (pending) {
        if (await uploadPosition(config, book, pending)) count++
        checked++
      }
      if (config.syncMarks && (allMarks || book.pendingMarks) && davConfig.value === config && !cancelling) {
        await exchangeMarks(config, book.id, true)
        merged++
      }
    } catch (error) {
      const reason = syncError(error)
      failures.value.push({ id: book.id, title: book.title, reason })
      if (/401|403|429|过于频繁/.test(reason)) { paused = true; break }
      if (/强 ETag|文件过大/.test(reason)) paused = true
    }
    done++
  }
  if (davConfig.value !== config) return
  if (cancelling) { syncMessage.value = '已停止同步，未完成的变更保留在本机。'; return }
  if (failures.value.length) {
    syncMessage.value = failures.value[0].reason + ' · ' + failures.value.length + ' 本失败，未完成的变更已保留。'
    if (config.auto && !paused) queueUpload(config, 60000)
    return
  }
  scanMarks = false
  syncMessage.value = count ? '已上传 ' + count + ' 本书的阅读进度。' :
    checked ? '核对了 ' + checked + ' 本书的阅读进度。' : '本机没有待上传的进度。'
  if (merged) syncMessage.value += '书摘已同步。'
  if (!differences.value.length && (checked || merged)) rememberLastSuccess(target, new Date().toLocaleString('zh-CN'))
}

export function syncError(error: unknown) {
  return error instanceof Error && /WebDAV|进度|书摘|服务器|设备|请输入/.test(error.message)
    ? error.message : '无法连接 WebDAV，请检查网络和目录地址。'
}

export function syncNow(manual = true, retryIds?: string[]): Promise<void> {
  if (running) return running
  const config = davConfig.value
  if (!config || config.scope === 'none' || (!manual && paused)) return Promise.resolve()
  cancelling = false
  if (manual) paused = false
  syncing.value = true
  running = uploadPending(config, manual, retryIds).catch(error => {
    syncMessage.value = syncError(error)
    if (davConfig.value === config && config.auto) queueUpload(config, 60000)
  }).finally(() => {
    currentTask.value = ''
    void refreshSyncState()
    syncing.value = false
    running = undefined
  })
  return running
}

function queueUpload(config: DavConfig, delay: number) {
  if (timer !== undefined) {
    if (delay !== 0) return
    clearTimeout(timer)
  }
  timer = window.setTimeout(async () => {
    timer = undefined
    if (running) await running
    if (davConfig.value === config) await syncNow(false)
  }, delay)
}
export function scheduleUpload(trigger: 'interval' | 'leave' = 'interval') {
  const config = davConfig.value
  void refreshSyncState()
  if (!config?.auto || paused || config.scope === 'none' || (config.rule !== 'both' && config.rule !== trigger)) return
  queueUpload(config, trigger === 'leave' ? 0 : config.intervalSeconds * 1000)
}
void configReady.then(() => scheduleUpload())
window.addEventListener('online', () => { scanMarks = true; scheduleUpload() })
