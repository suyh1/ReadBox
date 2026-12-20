const { app, BrowserWindow, dialog, ipcMain, globalShortcut, safeStorage, screen, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { dataDirectory, saveJson, storageStats, reconnect } = require('./data-directory.cjs')

const primary = app.requestSingleInstanceLock()
let storage
if (primary) {
  try {
    const installDir = app.isPackaged && process.platform === 'win32' ? path.dirname(process.execPath) : undefined
    storage = dataDirectory(app.getPath('userData'), installDir)
    app.setPath('sessionData', storage.current)
  } catch (error) {
    storage = undefined
    app.whenReady().then(async () => {
      const choice = await dialog.showMessageBox({
        type: 'error', title: '无法打开 ReadBox 数据目录', message: error.message,
        buttons: ['重新检测', '定位原书库', '退出'], defaultId: 0, cancelId: 2,
      })
      if (choice.response === 1) {
        const folder = await dialog.showOpenDialog({ title: '选择原来的 ReadBox 目录', properties: ['openDirectory'] })
        if (!folder.canceled) {
          try { reconnect(app.getPath('userData'), folder.filePaths[0]) }
          catch { dialog.showErrorBox('书库未更改', '所选目录无法写入或与原书库标识不符，请检查后重新启动。') }
        }
      }
      if (choice.response !== 2) app.relaunch()
      app.exit(1)
    })
  }
}
const dataRoot = storage?.current ?? app.getPath('userData')
const preferences = path.join(dataRoot, 'display.json')
const page = path.join(__dirname, '../dist/index.html')
if (process.platform === 'win32') app.setAppUserModelId('io.github.suyh1.readbox')
const shortcutFile = path.join(dataRoot, 'shortcut.json')
const davFile = path.join(dataRoot, 'webdav.json')

let accelerator = 'F8'
let registered = ''
try {
  accelerator = JSON.parse(fs.readFileSync(shortcutFile, 'utf8')).shortcut
} catch { /* First launch uses the default. */ }

function showWindow() {
  if (window?.isMinimized()) window.restore()
  window?.show()
  window?.focus()
}
function registerShortcut(key) {
  return globalShortcut.register(key, () => {
    if (window?.isVisible() && !window.isMinimized()) window.hide()
    else showWindow()
  })
}
function setShortcut(key) {
  if (typeof key !== 'string' || (key && !/^(?:(?:Control|Alt|Shift|Super)\+)*(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space)$/.test(key))) {
    throw new Error('请选择有效的老板键')
  }
  if (key !== registered && key && !registerShortcut(key)) throw new Error('快捷键已被占用或系统不支持')
  try {
    saveJson(shortcutFile, { shortcut: key })
  } catch (error) {
    if (key && key !== registered) globalShortcut.unregister(key)
    throw error
  }
  if (registered && registered !== key) globalShortcut.unregister(registered)
  registered = accelerator = key
  return { key, active: !!registered }
}

let hardwareRequested = false
try {
  hardwareRequested = JSON.parse(fs.readFileSync(preferences, 'utf8')).hardwareAcceleration === true
} catch (error) {
  if (error.code !== 'ENOENT') console.warn('无法读取显示设置，使用软件绘制')
}
const startupPreference = hardwareRequested
const forceSoftware = app.commandLine.hasSwitch('disable-gpu')
if (!startupPreference || forceSoftware) app.disableHardwareAcceleration()
if (process.platform === 'linux' && process.arch === 'arm64') app.commandLine.appendSwitch('ozone-platform', 'x11')

if (process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland') {
  app.commandLine.appendSwitch('enable-features', 'GlobalShortcutsPortal')
}

let window
async function rendering() {
  let gpuCompositing = false
  if (startupPreference && !forceSoftware) {
    try {
      await app.getGPUInfo('basic')
      gpuCompositing = app.getGPUFeatureStatus().gpu_compositing === 'enabled'
    } catch {
      gpuCompositing = null
    }
  }
  return {
    hardwareRequested, forceSoftware,
    restartRequired: hardwareRequested !== startupPreference,
    gpuCompositing,
  }
}

function checkCaller(event) {
  if (!window || event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame.url.split('#', 1)[0] !== pathToFileURL(page).href) throw new Error('无效的设置请求')
}

function isReadingWindowActive() {
  return !!window && window.isVisible() && !window.isMinimized() && window.isFocused()
}

const stateFile = path.join(app.getPath('userData'), 'window.json')
function windowState() {
  try {
    const { bounds, maximized } = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger)) return
    const area = screen.getDisplayMatching(bounds).workArea
    const width = Math.min(Math.max(360, bounds.width), area.width)
    const height = Math.min(Math.max(300, bounds.height), area.height)
    const x = Math.max(area.x, Math.min(bounds.x, area.x + area.width - width))
    const y = Math.max(area.y, Math.min(bounds.y, area.y + area.height - height))
    return { bounds: { x, y, width, height }, maximized }
  } catch { return undefined }
}
const incoming = []
let readyForFiles = false
async function openFiles(args = [], cwd = process.cwd()) {
  for (const arg of args) {
    if (!arg.startsWith('-') && /\.epub$/i.test(arg)) incoming.push(path.resolve(cwd, arg))
  }
  if (!readyForFiles || !incoming.length) return
  const files = []
  const failed = []
  for (const file of incoming.splice(0)) {
    try {
      if (!(await fs.promises.stat(file)).isFile()) throw Error()
      files.push({ name: path.basename(file), bytes: await fs.promises.readFile(file) })
    } catch { failed.push(path.basename(file)) }
  }
  if (window && files.length) window.webContents.send('files:open', files)
  if (window && failed.length) void dialog.showMessageBox(window, {
    type: 'warning', message: '部分文件无法读取，请检查权限。', detail: failed.join('\n'),
  })
}
function restart(software) {
  window.webContents.session.flushStorageData()
  const args = process.argv.slice(1).filter(arg => arg !== '--disable-gpu' && !/\.epub$/i.test(arg))
  if (software) args.push('--disable-gpu')
  app.relaunch({ args })
  app.quit()
}
function openWindow() {
  const saved = windowState()
  window = new BrowserWindow({
    width: 960, height: 680, autoHideMenuBar: true,
    ...saved?.bounds,
    icon: path.join(__dirname, 'icons/readbox.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
    },
  })
  if (saved?.maximized) window.maximize()
  window.on('close', () => {
    try { saveJson(stateFile, { bounds: window.getNormalBounds(), maximized: window.isMaximized() }) }
    catch { /* A read-only profile must not prevent quitting. */ }
  })
  for (const event of ['hide', 'minimize', 'blur']) {
    window.on(event, () => window.webContents.send('window:activity', false))
  }
  for (const event of ['show', 'restore', 'focus']) {
    window.on(event, () => window.webContents.send('window:activity', isReadingWindowActive()))
  }
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.on('closed', () => { window = null })
  return window.loadFile(page)
}

if (!primary) {
  app.quit()
} else if (storage) {
  void openFiles(process.argv.slice(1))
  app.on('second-instance', (_event, args, cwd) => { showWindow(); void openFiles(args.slice(1), cwd) })
  app.on('will-quit', () => globalShortcut.unregisterAll())
  ipcMain.handle('window:active', event => { checkCaller(event); return isReadingWindowActive() })
  ipcMain.handle('storage:read', event => { checkCaller(event); return storage.current })
  ipcMain.handle('files:ready', event => { checkCaller(event); readyForFiles = true; return openFiles() })
  ipcMain.handle('storage:stats', event => { checkCaller(event); return storageStats(storage.current) })
  ipcMain.handle('storage:open', async event => {
    checkCaller(event)
    if (await shell.openPath(storage.current)) throw new Error('无法打开当前目录。')
  })
  ipcMain.handle('dav:protected', event => {
    checkCaller(event)
    return safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
  })
  ipcMain.handle('display:restart', (event, software) => { checkCaller(event); restart(software === true) })
  let choosingDirectory = false
  ipcMain.handle('storage:migrate', async event => {
    checkCaller(event)
    if (choosingDirectory) return
    choosingDirectory = true
    try {
      const choice = await dialog.showOpenDialog(window, {
        title: '选择存放 ReadBox 数据的位置', properties: ['openDirectory', 'createDirectory'],
      })
      if (choice.canceled) return
      const parent = choice.filePaths[0]
      const target = storage.destination(parent)
      const { used, free } = await storageStats(storage.current, parent)
      const size = n => Math.ceil(n / 1048576) + ' MiB'
      if (free < used) throw new Error('目标空间不足，需要 ' + size(used) + '，可用 ' + size(free) + '。')
      const confirmation = await dialog.showMessageBox(window, {
        type: 'question', message: '重启并迁移书库？',
        detail: '原目录：' + storage.current + '\n新目录：' + target + '\n需要约 ' + size(used) + '，可用 ' + size(free) +
          '。\n\n将迁移书籍、笔记、阅读进度、账户配置和偏好。复制并校验后会清理原数据。请保持磁盘连接，大书库可能需要几分钟。',
        buttons: ['取消', '迁移并重启'], defaultId: 0, cancelId: 0,
      })
      if (confirmation.response !== 1) return
      storage.schedule(parent)
      restart(false)
    } finally {
      choosingDirectory = false
    }
  })
  ipcMain.handle('shortcut:read', event => {
    checkCaller(event)
    return { key: accelerator, active: !!registered }
  })
  ipcMain.handle('shortcut:write', (event, key) => { checkCaller(event); return setShortcut(key) })
  ipcMain.handle('dav:read', event => {
    checkCaller(event)
    if (!fs.existsSync(davFile)) return null
    const config = JSON.parse(fs.readFileSync(davFile, 'utf8'))
    if (config.encrypted) config.password = safeStorage.decryptString(Buffer.from(config.password, 'base64'))
    return config
  })
  ipcMain.handle('dav:save', (event, config) => {
    checkCaller(event)
    if (!config) { fs.rmSync(davFile, { force: true }); return }
    const encrypted = safeStorage.isEncryptionAvailable()
    saveJson(davFile, { ...config, encrypted,
      password: encrypted ? safeStorage.encryptString(config.password).toString('base64') : config.password })
  })
  ipcMain.handle('dav:request', async (event, config, id, write) => {
    checkCaller(event)
    return (await import('./webdav.mjs')).requestProgress(config, id, write)
  })
  ipcMain.handle('dav:probe', async (event, config) => {
    checkCaller(event)
    return (await import('./webdav.mjs')).probeDirectory(config)
  })
  ipcMain.handle('dav:marks', async (event, config, id, write) => {
    checkCaller(event)
    return (await import('./webdav.mjs')).requestMarks(config, id, write)
  })
  ipcMain.handle('display:read', event => { checkCaller(event); return rendering() })
  ipcMain.handle('display:write', (event, enabled) => {
    checkCaller(event)
    if (typeof enabled !== 'boolean') throw new TypeError('无效的显示设置')
    saveJson(preferences, { hardwareAcceleration: enabled })
    hardwareRequested = enabled
    return rendering()
  })
  app.whenReady().then(() => {
    if (storage.notice) dialog.showMessageBoxSync({ type: 'warning', title: '数据迁移', message: storage.notice })
    try { if (accelerator && registerShortcut(accelerator)) registered = accelerator } catch { /* Configurable in settings. */ }
    return openWindow()
  }).catch(async error => {
    console.error(error)
    const result = await dialog.showMessageBox({ type: 'error', message: '本地界面加载失败',
      buttons: ['重试', '用软件绘制重启', '退出'], cancelId: 2 })
    if (result.response !== 2 && window) restart(result.response === 1)
    else app.exit(1)
  })
  app.on('window-all-closed', () => app.quit())
}
