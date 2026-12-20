import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { chromium } from 'playwright-core'

// Two independent browser profiles share only the fake DAV server and EPUB bytes.
const files = new Map()
let sequence = 0
let collisions = 0
let barrier
let weakMarks = false
const server = createServer(async (req, res) => {
  if (!req.url.startsWith('/dav/')) {
    const path = req.url === '/' ? 'index.html' : req.url.slice(1)
    if (path !== 'index.html' && !/^assets\/[\w.-]+\.(css|js)$/.test(path)) return res.writeHead(404).end()
    const data = await readFile(new URL('../dist/' + path, import.meta.url))
    return res.writeHead(200, { 'Content-Type': path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html' }).end(data)
  }
  if (req.method === 'PROPFIND') return res.writeHead(207).end('<D:collection xmlns:D="DAV:"/>')
  const file = files.get(req.url)
  if (req.method === 'GET') {
    if (!file) return res.writeHead(404).end()
    const weak = weakMarks && req.url.endsWith('.marks.json')
    return res.writeHead(200, { etag: weak ? 'W/' + file.etag : file.etag }).end(file.body)
  }
  if (req.method !== 'PUT') return res.writeHead(405).end()
  let body = ''
  for await (const chunk of req) body += chunk
  if (barrier && req.url.endsWith('.marks.json')) {
    const gate = barrier
    if (++gate.waiting === 2) { barrier = undefined; gate.resolve() }
    await gate.promise
  }
  const current = files.get(req.url)
  if (current ? req.headers['if-match'] !== current.etag : req.headers['if-none-match'] !== '*') {
    collisions++
    return res.writeHead(412).end()
  }
  files.set(req.url, { etag: '"' + ++sequence + '"', body })
  res.writeHead(201).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ channel: 'chrome' })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const close = page => button(page, '关闭面板').click()
const errors = []
async function device(options = {}, savedPreferences) {
  const context = await browser.newContext({ viewport: { width: 1120, height: 800 }, ...options })
  const p = await context.newPage()
  p.on('pageerror', e => errors.push(e.message))
  p.setDefaultTimeout(10000)
  await p.goto(origin)
  if (savedPreferences) await p.evaluate(prefs => localStorage.setItem('reader-preferences', JSON.stringify(prefs)), savedPreferences)
  await button(p, '开始试读').click()
  await p.frameLocator('iframe').getByText('窗边的一页', { exact: true }).waitFor()
  await p.locator('.reader.focused').waitFor()
  await p.keyboard.press('Escape')
  return p
}
async function settings(p) {
  await button(p, '阅读设置').click()
  await button(p, '管理同步').click()
}
async function configure(p) {
  await settings(p)
  assert.equal(await p.getByLabel('同步书签、划线和笔记').isChecked(), false)
  await p.getByLabel('WebDAV 目录 URL').fill(origin + '/dav/')
  await p.getByLabel('用户名', { exact: true }).fill('reader')
  await p.getByLabel('应用密码', { exact: true }).fill('test')
  await p.getByRole('radio', { name: '手动同步' }).check()
  await p.getByLabel('同步书签、划线和笔记').check()
  await button(p, '保存设置').click()
  await p.getByText('同步设置已保存。').waitFor()
  await close(p)
}
async function sync(p, message = /书摘已同步/) {
  await settings(p)
  await button(p, '立即同步').click()
  await p.waitForFunction(() => [...document.querySelectorAll('.sync-actions button')].some(b => b.textContent.trim() === '立即同步' && !b.disabled))
  await p.locator('.sync-status').filter({ hasText: message }).waitFor()
  await close(p)
}
async function newNote(p, note) {
  await p.frameLocator('iframe').locator('p').first().evaluate(el => {
    const range = el.ownerDocument.createRange()
    range.selectNodeContents(el)
    const selection = el.ownerDocument.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await button(p, '写笔记').click()
  await p.getByLabel('我的笔记').fill(note)
  await button(p, '保存笔记').click()
  await p.locator('.reader-dialog[open]').waitFor({ state: 'hidden' })
}
async function noteAction(p, text, action, replacement) {
  await button(p, '书摘').click()
  const row = p.locator('.mark').filter({ has: p.getByText(text, { exact: true }) })
  await button(row, action).click()
  if (replacement) {
    await p.getByLabel('我的笔记').fill(replacement)
    await button(p, '保存笔记').click()
    await p.locator('.reader-dialog[open]').waitFor({ state: 'hidden' })
  } else {
    await row.waitFor({ state: 'detached' })
    await close(p)
  }
}
const cloud = () => JSON.parse([...files.entries()].find(([key]) => key.endsWith('.marks.json'))[1].body)
// Recreate two pre-sync installations with identical unversioned notes.
async function installLegacyNote(page, copy) {
  return page.evaluate(async imported => {
    const opened = indexedDB.open('readbox-library')
    await new Promise(resolve => { opened.onsuccess = resolve })
    const db = opened.result
    const tx = db.transaction('books', 'readwrite')
    const books = tx.objectStore('books')
    const request = books.getAll()
    let mark
    request.onsuccess = () => {
      const book = request.result[0]
      mark = imported || book.marks[0]
      delete mark.revision
      book.marks = [mark]
      delete book.pendingMarks
      delete book.removedRevisions
      books.put(book)
    }
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject })
    db.close()
    return mark
  }, copy)
}
try {
  const phone = await device({ viewport: { width: 400, height: 869 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/135.0 Mobile Safari/537.36' }, { margin: '宽松' })
  const screen = await phone.context().newCDPSession(phone)
  await screen.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 24, bottom: 8 } })
  async function tapPage(fraction) {
    // The footnote can land at mid-screen with the CI runner's fonts. Tap ordinary page content.
    const point = await phone.waitForFunction(fraction => {
      const area = document.querySelector('.viewport')?.getBoundingClientRect()
      const frame = document.querySelector('.viewport iframe')
      if (!area || !frame || !document.querySelector('.page-info small')) return false
      const bounds = frame.getBoundingClientRect()
      const x = area.x + area.width * fraction
      for (const offset of [.76, .34, .5]) {
        const y = area.y + area.height * offset
        const target = frame.contentDocument.elementFromPoint(x - bounds.x, y - bounds.y)
        if (document.elementFromPoint(x, y) === frame && target && !target.closest('a,button')) return { x, y }
      }
      return false
    }, fraction)
    const { x, y } = await point.jsonValue()
    await point.dispose()
    await phone.touchscreen.tap(x, y)
  }
  assert.equal(await button(phone, '下一页').count(), 0)
  assert.equal(await button(phone, '上一页').count(), 0)
  const normalBounds = await phone.locator('.viewport').boundingBox()
  assert.deepEqual(normalBounds, { x: 18, y: 28, width: 364, height: 829 })
  const currentPage = await phone.locator('.page-info small').textContent()
  await tapPage(.5)
  await phone.locator('.reader.focused').waitFor()
  assert.equal(await button(phone, '退出专注').count(), 0)
  assert.deepEqual(await phone.locator('.viewport').boundingBox(), normalBounds)
  assert.equal(await button(phone, '阅读设置').count(), 0)
  await tapPage(.5)
  await button(phone, '阅读设置').click()
  assert.deepEqual(await phone.locator('.viewport').boundingBox(), normalBounds)
  assert.equal(await phone.locator('.page-info small').textContent(), currentPage)
  for (const [label, key] of [['上边距', 'ArrowRight'], ['下边距', 'ArrowLeft'], ['左边距', 'ArrowLeft'], ['右边距', 'ArrowRight']]) {
    await phone.getByRole('slider', { name: label }).press(key)
  }
  const portraitBounds = { x: 17, y: 29, width: 364, height: 829 }
  assert.deepEqual(await phone.locator('.viewport').boundingBox(), portraitBounds)
  await phone.getByLabel('翻页动画').selectOption('横向揭页')
  await button(phone, '精细排版').click()
  await phone.getByLabel('首行缩进').selectOption('两字')
  await close(phone)
  await tapPage(.85)
  await phone.frameLocator('iframe').getByRole('heading', { name: '折角与余白' }).waitFor()
  assert.equal(await phone.frameLocator('iframe').locator('p').first().evaluate(p =>
    parseFloat(getComputedStyle(p).textIndent) / parseFloat(getComputedStyle(p).fontSize)), 2)
  await button(phone, '加书签').click()
  await button(phone, '已加书签').waitFor()
  await button(phone, '书摘').click()
  await phone.locator('.mark').getByText('书签 · 折角与余白').waitFor()
  await close(phone)
  await button(phone, '返回书房').click()
  await phone.locator('input[type=file]').setInputFiles(fileURLToPath(new URL('./fixtures/spreads.epub', import.meta.url)))
  const pageNumber = n => phone.waitForFunction(n =>
    document.querySelector('.page-info small')?.textContent.trim().startsWith(n + ' / 8'), n)
  await pageNumber(1)
  assert.deepEqual(await phone.locator('.viewport').boundingBox(), portraitBounds)
  await tapPage(.85)
  await pageNumber(2)
  await tapPage(.85)
  await pageNumber(3)
  await tapPage(.15)
  await pageNumber(2)
  await tapPage(.5)
  await button(phone, '阅读设置').click()
  assert.equal(await phone.getByLabel('翻页动画').inputValue(), '横向揭页')
  await phone.getByRole('slider', { name: '上边距' }).press('End')
  assert.deepEqual(await phone.locator('.viewport').boundingBox(), { x: 17, y: 104, width: 364, height: 754 })
  await pageNumber(2)
  await phone.emulateMedia({ reducedMotion: 'reduce' })
  await phone.locator('select[aria-label="翻页动画"]:disabled').waitFor()
  await phone.getByLabel('阅读方式').selectOption('scrolled-doc')
  assert.equal(await phone.getByLabel('翻页动画').count(), 0)
  await phone.setViewportSize({ width: 740, height: 400 })
  await screen.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, right: 0, bottom: 0, left: 32 } })
  assert.deepEqual(await phone.locator('.viewport').boundingBox(), { x: 49, y: 80, width: 672, height: 317 })
  await button(phone, '恢复默认页边距').click()
  assert.deepEqual(await phone.locator('.viewport').boundingBox(), { x: 38, y: 4, width: 696, height: 392 })
  await close(phone)
  const scrollBounds = await phone.locator('.viewport').boundingBox()
  await button(phone, '收起阅读工具').click()
  await phone.locator('.reader.focused').waitFor()
  assert.deepEqual(await phone.locator('.viewport').boundingBox(), scrollBounds)
  assert.equal(await phone.locator('.reader-footer').evaluate(el => el.getAnimations().length), 0)
  await phone.context().close()

  const a = await device(), b = await device()
  const handle = button(a, '收起阅读工具')
  await handle.hover()
  await a.mouse.down()
  const grip = await handle.boundingBox()
  await a.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 50, { steps: 5 })
  await a.mouse.up()
  await a.locator('.reader.focused').waitFor()
  await a.keyboard.press('Escape')
  await button(a, '目录').click()
  await button(a, '折角与余白').click()
  await a.frameLocator('iframe').getByRole('heading', { name: '折角与余白' }).waitFor()
  await newNote(a, '共同底稿')
  await Promise.all([a,b].map(p => button(p, '返回书房').click()))
  await installLegacyNote(b, await installLegacyNote(a))
  await Promise.all([a,b].map(p => button(p, '接着读').click()))
  await Promise.all([a,b].map(async p => {
    await p.locator('.reader.focused').waitFor()
    await p.keyboard.press('Escape')
  }))
  await Promise.all([configure(a), configure(b)])
  await sync(a)
  await sync(b)
  assert.equal(cloud().marks.length, 1)
  assert.match(cloud().marks[0].revision, /^[0-9a-f]{64}$/)
  await Promise.all([noteAction(a, '共同底稿', '编辑笔记', '甲端修改'), noteAction(b, '共同底稿', '编辑笔记', '乙端修改')])
  weakMarks = true
  await sync(a, /强 ETag/)
  assert.equal(cloud().marks[0].note, '共同底稿')
  weakMarks = false
  barrier = { ...Promise.withResolvers(), waiting: 0 }
  await Promise.all([sync(a), sync(b)])
  assert.ok(collisions >= 1)
  assert.deepEqual(cloud().marks.map(m => m.note).sort(), ['乙端修改','甲端修改'])
  await sync(a)
  await button(a, '书摘').click()
  const filter = a.getByLabel('搜索本书书摘')
  await filter.fill('甲端修改')
  assert.equal(await a.locator('.mark').count(), 1)
  assert.equal(await button(a, '采用此版').count(), 0)
  await button(a, '对比版本').click()
  await a.locator('.variant').getByText('乙端修改', { exact: true }).waitFor()
  assert.equal(await button(a, '确认处理').isEnabled(), false)
  await a.locator('label.variant').filter({ hasText: '甲端修改' }).getByRole('radio').check()
  await button(a, '确认处理').click()
  await filter.fill('')
  assert.equal(await a.locator('.mark').count(), 1)
  await close(a)
  await sync(a)
  await sync(b)
  assert.deepEqual(cloud().marks.map(m => m.note), ['甲端修改'])

  await a.context().setOffline(true)
  await noteAction(a, '甲端修改', '移除')
  await sync(a, /无法连接/)
  await noteAction(b, '甲端修改', '编辑笔记', '跨书验收 · 离线编辑')
  await sync(b)
  await a.context().setOffline(false)
  await sync(a)
  assert.equal(cloud().marks[0].note, '跨书验收 · 离线编辑')

  // Leave the book somewhere else. A global result must override its saved position.
  await button(a, '目录').click()
  await button(a, '窗边的一页').click()
  await a.frameLocator('iframe').getByRole('heading', { name: '窗边的一页' }).waitFor()
  await button(a, '返回书房').click()
  await a.locator('input[type=file]').setInputFiles(fileURLToPath(new URL('./fixtures/spreads.epub', import.meta.url)))
  await newNote(a, '跨书验收 · 第二本')
  await button(a, '返回书房').click()
  await button(a, '书摘').click()
  await a.getByLabel('搜索全库书摘').fill('跨书验收')
  assert.equal(await a.locator('.library-mark').count(), 2)
  await a.locator('.library-mark').filter({ hasText: '离线编辑' }).click()
  await a.frameLocator('iframe').getByRole('heading', { name: '折角与余白' }).waitFor()

  await a.keyboard.press('Escape')
  await button(a, '固定侧栏').click()
  const side = a.getByRole('complementary', { name: '常驻侧栏' })
  await button(side, '窗边的一页').click()
  await a.frameLocator('iframe').getByRole('heading', { name: '窗边的一页' }).waitFor()
  await button(side, '书摘').click()
  await button(side, '回到原文').click()
  await a.frameLocator('iframe').getByRole('heading', { name: '折角与余白' }).waitFor()
  await a.setViewportSize({ width: 700, height: 800 })
  await side.waitFor({ state: 'hidden' })
  await a.setViewportSize({ width: 1120, height: 800 })
  await side.waitFor()
  await button(a, '专注阅读').click()
  await side.waitFor({ state: 'hidden' })
  await a.keyboard.press('Escape')
  await side.waitFor()
  await button(a, '返回书摘').click()
  await a.waitForFunction(() => document.activeElement?.classList.contains('library-mark'))
  assert.equal(await a.getByLabel('搜索全库书摘').inputValue(), '跨书验收')
  assert.match(await a.locator('.library-mark:focus').innerText(), /离线编辑/)
  await a.locator('.library-mark').filter({ hasText: '离线编辑' }).click()
  await a.locator('.reader.focused').waitFor()
  await a.keyboard.press('Escape')
  await side.locator('.mark').getByText('跨书验收 · 离线编辑').waitFor()
  await button(a, '收起常驻侧栏').click()

  await noteAction(a, '跨书验收 · 离线编辑', '移除')
  await sync(a)
  await sync(b) // unchanged stale revision cannot resurrect a deleted note
  await button(b, '书摘').click()
  await b.getByText(/还没有书摘/).waitFor()
  assert.equal(cloud().marks.length, 0)
  await close(b)
  await newNote(b, '双方准备删除的笔记')
  await sync(b)
  await sync(a)
  await Promise.all([a, b].map(p => noteAction(p, '双方准备删除的笔记', '移除')))
  await sync(a)
  const before = sequence
  await sync(b)
  assert.equal(sequence, before)
  assert.equal(cloud().marks.length, 0)
  assert.deepEqual(errors, [])
  console.log('双设备条件写入、编辑冲突择版、离线删除与编辑、旧副本合并、跨书定位和常驻侧栏通过')
} finally {
  barrier?.resolve()
  await browser.close()
  server.closeAllConnections()
  server.close()
}
