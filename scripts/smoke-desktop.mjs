import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { _electron as electron } from 'playwright-core'

const profile = await mkdtemp(path.join(os.tmpdir(), 'readbox-display-'))
const executablePath = process.argv[2]
const secondProfile = await mkdtemp(path.join(os.tmpdir(), 'readbox-sync-'))
const documents = new Map()
let writes = 0
let offline = false
const collections = new Set(['/dav/'])
let conflict = false
const server = createServer(async (req, res) => {
  const file = documents.get(req.url)
  if (offline) res.writeHead(503)
  else if (req.headers.authorization !== 'Basic ' + Buffer.from('reader:app-password').toString('base64')) res.writeHead(401)
  else if (req.method === 'PROPFIND') {
    assert.equal(req.headers.depth, '0')
    if (collections.has(req.url)) {
      res.writeHead(207, { 'Content-Type': 'application/xml' })
      res.end('<D:multistatus xmlns:D="DAV:"><D:response><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response></D:multistatus>')
      return
    }
    const parent = new URL('../', 'http://localhost' + req.url).pathname
    res.writeHead(collections.has(parent) ? 404 : 409)
  }
  else if (req.method === 'MKCOL') {
    const parent = new URL('../', 'http://localhost' + req.url).pathname
    if (!collections.has(parent)) res.writeHead(409)
    else {
      // Another client creates the collection between PROPFIND and MKCOL.
      collections.add(req.url)
      res.writeHead(req.url.endsWith('/ReadBox/') ? 409 : 201)
    }
  }
  else if (!/^\/dav\/books\/ReadBox\/[a-f0-9]{64}(?:\.marks)?\.json$/.test(req.url)) res.writeHead(400)
  else if (req.method === 'GET' && file) { res.writeHead(200, { etag: file.etag }); res.end(file.json); return }
  else if (req.method === 'GET') res.writeHead(collections.has('/dav/books/ReadBox/') ? 404 : 409,
    { 'Last-Modified': new Date().toUTCString() })
  else if (req.method === 'PUT') {
    if (conflict) res.writeHead(412)
    else if (!collections.has('/dav/books/ReadBox/')) res.writeHead(409)
    else if (file ? req.headers['if-match'] !== file.etag : req.headers['if-none-match'] !== '*') res.writeHead(412)
    else {
      let json = ''
      for await (const chunk of req) json += chunk
      documents.set(req.url, { json, etag: '"' + ++writes + '"' })
      res.writeHead(201)
    }
  } else res.writeHead(405)
  res.end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
async function configure(page, auto) {
  const button = name => page.getByRole('button', { name, exact: true })
  await page.getByRole('button', { name: '进度同步', exact: true }).click()
  const base = 'http://127.0.0.1:' + server.address().port + '/dav/'
  assert.equal(await page.getByLabel('WebDAV 目录 URL').inputValue(), 'https://dav.jianguoyun.com/dav/')
  await page.getByLabel('WebDAV 目录 URL').fill(base)
  await page.getByLabel('用户名', { exact: true }).fill('reader')
  const password = page.getByLabel('应用密码', { exact: true })
  await password.fill('incorrect')
  await button('检测连接').click()
  await page.getByText(/WebDAV 拒绝访问/).waitFor()
  await password.fill('app-password')
  await page.getByLabel('仅本次使用，退出后重新登录').uncheck()
  await button('显示应用密码').click()
  assert.equal(await password.getAttribute('type'), 'text')
  await button('隐藏应用密码').click()
  assert.equal(await password.getAttribute('type'), 'password')
  await button('检测连接').click()
  await page.getByText('连接成功，目录可读取。').waitFor()
  await page.getByLabel('WebDAV 目录 URL').fill(base + 'books/')
  await page.getByRole('radio', { name: auto ? '自动同步' : '手动同步' }).check()
  if (auto) {
    await page.getByRole('radio', { name: '定时上传' }).check()
    await page.getByLabel('上传间隔（秒）').fill('2')
  }
  await page.getByRole('button', { name: '保存设置' }).click()
  await page.getByText('同步设置已保存。').waitFor()
  await page.getByRole('button', { name: '关闭面板', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
}
async function launch(extraArgs, verify, dataDir = profile) {
  const app = await electron.launch({
    executablePath, args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + dataDir, ...extraArgs], chromiumSandbox: true,
    timeout: 30000,
  })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(12000)
    page.on('pageerror', error => console.error('页面异常', error.message))
    await page.locator('#ready').waitFor()
    await page.getByRole("button", { name: "桌面设置" }).click()
    const toggle = page.getByRole('switch', { name: '启用硬件加速' })
    await toggle.waitFor()
    try {
      await verify(page, toggle, app)
    } catch (error) {
      console.error('窗口状态', await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        return { focused: win.isFocused(), minimized: win.isMinimized(), visible: win.isVisible() }
      }), await page.evaluate(() => ({
        hidden: document.hidden, focus: document.hasFocus(), info: document.querySelector('.page-info')?.textContent,
        time: document.querySelector('.time-stats')?.textContent, message: document.querySelector('.reader-status')?.textContent,
        screen: document.body.innerText.slice(0,450), sync: document.querySelector('.sync-test small')?.textContent, status: document.querySelector('.sync-status')?.textContent,
      })))
      throw error
    }
  } finally {
    await app.close()
  }
}

try {
  await launch([], async (page, toggle, app) => {
    const shortcut = page.getByRole('textbox', { name: '老板键快捷键' })
    assert.equal(await shortcut.inputValue(), 'F8')
    assert.ok(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('F8')))
    await shortcut.press('Control+Alt+J')
    assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('F8')), true)
    await page.getByRole('button', { name: '应用快捷键' }).click()
    await page.getByText('老板键已生效。').waitFor()
    assert.ok(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+J')))
    await shortcut.press('F9')
    await page.getByRole('button', { name: '应用快捷键' }).click()
    await page.waitForFunction(() => document.querySelector('.shortcut-input')?.value === 'F9')
    assert.ok(await app.evaluate(({ globalShortcut }) =>
      globalShortcut.isRegistered('F9') && !globalShortcut.isRegistered('Control+Alt+J') && !globalShortcut.isRegistered('F8')))
    assert.equal(await toggle.isChecked(), false)
    await page.getByText('当前使用软件合成').waitFor()
    await toggle.check()
    await page.getByText('设置已保存，下次启动时生效。').waitFor()
  })
  await launch(['--disable-gpu'], async (page, toggle) => {
    assert.equal(await page.getByLabel('老板键快捷键').inputValue(), 'F9')
    assert.equal(await toggle.isChecked(), true)
    await page.getByText('本次启动已强制使用软件绘制。').waitFor()
    await page.getByText('当前使用软件合成').waitFor()
    await toggle.uncheck()
    await page.getByText('设置已保存，下次启动时生效。').waitFor()
  })
  await launch([], async (page, _toggle, app) => {
    const button = name => page.getByRole('button', { name, exact: true })
    await button('关闭面板').click()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await button('书架').click()
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    await page.setViewportSize({ width: 320, height: 640 })
    assert.ok(await page.evaluate(() => {
      const width = document.documentElement.clientWidth
      return document.documentElement.scrollWidth <= width &&
        [...document.querySelectorAll('.destinations button, .shelf-filters button, .sort select')].every(control => {
          const bounds = control.getBoundingClientRect()
          return bounds.width > 0 && bounds.left >= 0 && bounds.right <= width
        })
    }))
    const search = page.getByRole('searchbox', { name: '搜索书名或作者' })
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
    assert.ok((await search.boundingBox()).width >= 100)
    await search.fill('可放大的书架')
    await search.fill('')
    await page.evaluate(() => { document.documentElement.style.fontSize = '' })
    const sort = page.getByRole('combobox', { name: '书架排序' })
    for (const width of [320, 481, viewport.width]) {
      await page.setViewportSize({ width, height: 900 })
      const [searchBox, sortBox] = await page.locator('.collection-controls').evaluate(el =>
        ['.search', 'select'].map(selector => el.querySelector(selector).getBoundingClientRect().toJSON()))
      assert.ok(Math.abs(sortBox.y - searchBox.y) < 0.5)
      assert.ok(Math.abs(sortBox.height - searchBox.height) < 0.5)
      assert.ok(sortBox.x > searchBox.x + searchBox.width)
    }
    await sort.click()
    const firstOption = await sort.locator('option').first().boundingBox()
    const trigger = await sort.boundingBox()
    assert.ok(firstOption.y >= trigger.y + trigger.height)
    assert.ok(Math.abs((firstOption.x + firstOption.width / 2) - (trigger.x + trigger.width / 2)) < 1)
    await page.keyboard.press('Escape')
    await sort.selectOption({ label: '书名' })
    assert.equal(await sort.inputValue(), '书名')
    await page.setViewportSize(viewport)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await button('书房').click()
    await button('开始试读').click()
    const frame = page.frameLocator('iframe')
    await frame.getByRole('heading', { name: '窗边的一页' }).waitFor()
    await frame.getByText('〔注〕').click()
    await page.locator('.footnote').waitFor()
    await button('关闭面板').click()
    await button('书内搜索').click()
    await page.getByRole('searchbox', { name: '搜索全书正文' }).fill('车票')
    await button('搜索').click()
    await page.getByText('找到 2 处').waitFor()
    await page.locator('.entries button').first().click()
    await frame.getByRole('heading', { name: '折角与余白' }).waitFor()
    await button('从这里接着读').click()
    await button('加书签').click()
    await button('已加书签').waitFor()
    await frame.locator('p').first().evaluate(paragraph => {
      const text = paragraph.firstChild
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, 8)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    })
    await button('写笔记').click()
    await page.getByLabel('我的笔记').fill('重读这一段')
    await button('保存笔记').click()
    await button('书摘').click()
    await page.getByText('重读这一段').waitFor()
    const excerpts = page.getByRole('searchbox', { name: '搜索本书书摘' })
    await excerpts.fill('折角与余白')
    assert.equal(await page.locator('.mark').count(), 2)
    await button('含笔记').click()
    assert.equal(await page.locator('.mark').count(), 1)
    await excerpts.fill('重读')
    await page.locator('.mark').getByText('重读这一段').waitFor()
    await button('书签').click()
    await button('清除筛选').click()
    assert.equal(await page.locator('.mark').count(), 2)
    await button('关闭面板').click()
    await button('阅读时长').click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus())
    await page.waitForFunction(() => /^[1-9]/.test(document.querySelector('.time-stats dd')?.textContent || ''))
    await button('关闭面板').click()
    await button('返回书房').click()
    await button('接着读').waitFor()
    await button('足迹').click()
    await button('30 天').click()
    const day = page.getByRole('slider', { name: '查看每日阅读时长' })
    assert.equal(await day.getAttribute('max'), '29')
    assert.equal(await day.inputValue(), '29')
    await day.press('Home')
    assert.match(await day.getAttribute('aria-valuetext'), /0 秒$/)
    await day.press('End')
    await page.waitForFunction(() => /，[1-9]/.test(document.querySelector('.plot input')?.getAttribute('aria-valuetext') || ''))
    await button('设置每日阅读目标').click()
    await button('30 分钟').click()
    await button('保存目标').click()
    await page.waitForFunction(() => !history.state?.shelfPanel)
    await button('书架').click()
    await page.setViewportSize({ width: 320, height: 640 })
    await button('书籍详情').click()
    const details = page.getByRole('dialog', { name: '书籍详情' })
    await details.getByText('折角与余白').waitFor()
    await button('展开抽屉').click()
    await button('收起抽屉').waitFor()
    await page.goBack()
    await details.waitFor({ state: 'detached' })
    await page.setViewportSize(viewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await button('书籍详情').click()
    assert.equal(await details.evaluate(el => el.getAnimations().length), 0)
    await page.keyboard.press('Escape')
    await details.waitFor({ state: 'detached' })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.reload()
    await button('足迹').click()
    await page.getByText('每日目标 · 30 分钟').waitFor()
    await button('书架').click()
    await button('正在阅读').click()
    await button('书籍详情').click()
    await button('标记为已读完').click()
    await button('取消读完标记').waitFor()
    await button('关闭面板').click()
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === '正在阅读')
    await page.getByText('没有符合条件的书籍').waitFor()
    await page.reload()
    await button('已读完').click()
    await button('书籍详情').click()
    await details.getByText('折角与余白').waitFor()
    await button('取消读完标记').click()
    await button('标记为已读完').waitFor()
    await button('关闭面板').click()
    await page.getByText('没有符合条件的书籍').waitFor()
    await button('正在阅读').click()
    await button('书籍详情').waitFor()
    await button('书房').click()
    await button('接着读').click()
    await page.locator('.reader.focused').waitFor()
    await page.keyboard.press('Escape')
    await frame.getByRole('heading', { name: '折角与余白' }).waitFor()
    await button('阅读时长').click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus())
    await page.waitForFunction(() => /^[1-9]/.test(document.querySelector('.time-stats dd')?.textContent || ''))
    await button('关闭面板').click()
    await page.setViewportSize({ width: 320, height: 640 })
    await page.waitForFunction(() => {
      const tools = document.querySelector('.reader-tools')
      const buttons = Array.from(tools.querySelectorAll('button'))
      return buttons.every(button => {
        const rect = button.getBoundingClientRect()
        return rect.width > 0 && rect.left >= 0 && rect.right <= window.innerWidth
      })
    })
  })
  await launch([], async (page) => {
    const button = name => page.getByRole('button', { name, exact: true })
    async function chooseFlow(value) {
      await button('阅读设置').click()
      await page.getByLabel('阅读方式').selectOption(value)
      await button('关闭面板').click()
    }
    async function expectPages(numbers) {
      // Check the visible text in each half, including the iframe's scroll offset.
      await page.waitForFunction(expected => {
        const frame = document.querySelector('iframe')
        if (!frame?.contentDocument?.body) return false
        const view = document.querySelector('.viewport').getBoundingClientRect()
        const offset = frame.getBoundingClientRect().left
        const visible = Array.from(frame.contentDocument.querySelectorAll('p')).flatMap(p => {
          const range = frame.contentDocument.createRange()
          range.selectNodeContents(p)
          const x = offset + range.getBoundingClientRect().left - view.left
          return x >= 0 && x < view.width ? [{ text: p.textContent, x }] : []
        })
        return visible.length === expected.length && visible.every(({ text, x }, i) =>
          text === '第 ' + expected[i] + ' 页' && (expected.length === 1 || Math.floor(x * 2 / view.width) === i))
      }, numbers)
      const range = numbers.join('–')
      await page.waitForFunction(prefix => document.querySelector('.page-info small')?.textContent.trim().startsWith(prefix), range + ' / 8')
    }

    await button('关闭面板').click()
    await button('书架').click()
    await configure(page, false)
    await button('书房').click()
    await page.setViewportSize({ width: 1000, height: 680 })
    await page.locator('input[type=file]').setInputFiles(fileURLToPath(new URL('./fixtures/spreads.epub', import.meta.url)))
    await expectPages([1])
    await page.keyboard.press('Escape')
    await button('目录').click()
    await button('第一辑').click()
    assert.equal(await button('第一页').count(), 0)
    await button('上卷').focus()
    await page.keyboard.press('Space')
    assert.equal(await button('上卷').getAttribute('aria-expanded'), 'false')
    assert.equal(await button('第一辑').count(), 0)
    await button('关闭面板').click()
    await button('目录').click()
    assert.equal(await button('上卷').getAttribute('aria-expanded'), 'true')
    assert.equal(await button('第一辑').getAttribute('aria-expanded'), 'true')
    assert.equal(await page.locator('.toc-list [aria-current]').textContent(), '第一页')
    await button('第五页').click()
    await expectPages([5])
    await button('目录').click()
    assert.equal(await page.locator('.toc-list [aria-current]').textContent(), '第五页')
    await button('跳转到第一辑').click()
    await expectPages([1])
    await chooseFlow('two-page')
    await expectPages([1, 2])
    assert.equal(await button('上一页').count(), 0)
    assert.equal(await button('下一页').count(), 0)
    await page.mouse.click(840, 180)
    await expectPages([3, 4])
    await page.keyboard.press('ArrowLeft')
    await expectPages([1, 2])
    await page.keyboard.press('PageDown')
    await expectPages([3, 4])
    await button('固定侧栏').click()
    await page.getByRole('complementary', { name: '常驻侧栏' }).waitFor()
    await expectPages([3])
    await button('收起常驻侧栏').click()
    await expectPages([3, 4])
    // Manual sync has no remote record yet. Reopen at the saved local spread.
    await button('返回书房').click()
    await button('接着读').click()
    await page.locator('.reader.focused').waitFor()
    await page.keyboard.press('Escape')
    await expectPages([3, 4])
    await page.mouse.click(10, 300)
    await expectPages([1, 2])
    const readingBounds = await page.locator('.viewport').boundingBox()
    await button('专注阅读').click()
    assert.deepEqual(await page.locator('.viewport').boundingBox(), readingBounds)
    await page.mouse.click(990, 45)
    await expectPages([3, 4])
    await page.mouse.click(160, 470)
    await expectPages([1, 2])
    await page.mouse.click(840, 180)
    await expectPages([3, 4])
    await page.mouse.click(10, 630)
    await expectPages([1, 2])
    await page.keyboard.press('ArrowRight')
    await expectPages([3, 4])
    await page.mouse.click(500, 300)
    await expectPages([3, 4])
    assert.deepEqual(await page.locator('.viewport').boundingBox(), readingBounds)
    await button('阅读设置').click()
    await button('管理同步').click()
    assert.equal(writes, 0)
    await button('立即同步').click()
    await page.getByText(/已上传 .* 本书的阅读进度/).waitFor()
    const initialWrites = writes
    await button('立即同步').click()
    await page.getByText('本机没有待上传的进度。').waitFor()
    assert.equal(writes, initialWrites)
    await button('关闭面板').click()
    await button('返回书房').click()
    await page.reload()
    await button('接着读').click()
    await page.locator('.reader.focused').waitFor()
    await page.keyboard.press('Escape')
    await expectPages([3, 4])
    await page.setViewportSize({ width: 720, height: 680 })
    await expectPages([3])
    await page.setViewportSize({ width: 1000, height: 680 })
    await expectPages([3, 4])
    await chooseFlow('paginated')
    await expectPages([3])
  })
  await launch([], async (page) => {
    const button = name => page.getByRole('button', { name, exact: true })
    await button('关闭面板').click()
    await configure(page, true)
    await page.locator('input[type=file]').setInputFiles(fileURLToPath(new URL('./fixtures/spreads.epub', import.meta.url)))
    const pageNumber = async n => page.waitForFunction(n =>
      document.querySelector('.page-info small')?.textContent.trim().startsWith(n + ' / 8'), n)
    await pageNumber(3)
    await page.keyboard.press('Escape')
    const before = writes
    await page.keyboard.press('PageDown')
    await pageNumber(4)
    await button('阅读设置').click()
    await button('管理同步').click()
    await page.getByText('已上传 1 本书的阅读进度。').waitFor()
    assert.ok(await page.getByRole('radio', { name: '定时上传' }).isChecked())
    assert.equal(await page.getByLabel('上传间隔（秒）').inputValue(), '2')
    await page.getByRole('radio', { name: '离开书籍时' }).check()
    await button('保存设置').click()
    await page.getByText('同步设置已保存。').waitFor()
    assert.equal(writes, before + 1)
    await button('关闭面板').click()
    offline = true
    await button('返回书房').click()
    await button('接着读').click()
    await page.locator('.reader.focused').waitFor()
    await page.keyboard.press('Escape')
    await pageNumber(4)
    await page.getByText(/HTTP 503/).waitFor()
    await page.keyboard.press('PageDown')
    await pageNumber(5)
    await button('阅读设置').click()
    await button('管理同步').click()
    offline = false
    conflict = true
    await button('立即同步').click()
    await page.locator('.sync-status').filter({ hasText: '另一台设备刚更新了进度' }).waitFor()
    assert.equal(writes, before + 1)
    conflict = false
    await button('立即同步').click()
    await page.getByText('已上传 1 本书的阅读进度。').waitFor()
    assert.equal(writes, before + 2)
    await button('关闭面板').click()
    await button('返回书房').click()
    await page.reload()
    await button('进度同步').click()
    assert.ok(await page.getByRole('radio', { name: '离开书籍时' }).isChecked())
    assert.equal(await page.getByLabel('WebDAV 目录 URL').inputValue(), 'http://127.0.0.1:' + server.address().port + '/dav/books/')
    assert.equal(await page.getByLabel('应用密码', { exact: true }).getAttribute('type'), 'password')
    await button('关闭面板').click()
    await button('接着读').click()
    await page.locator('.reader.focused').waitFor()
    await page.keyboard.press('Escape')
    await pageNumber(5)
    await page.keyboard.press('PageDown')
    await pageNumber(6)
    await page.waitForTimeout(2200)
    assert.equal(writes, before + 2)
    await button('返回书房').click()
    await page.waitForFunction(() => !document.querySelector('.reader'))
    await page.getByRole('button', { name: '进度同步', exact: true }).click()
    await page.getByText('已上传 1 本书的阅读进度。').waitFor()
    assert.equal(writes, before + 3)
    await page.getByLabel('同步书签、划线和笔记').check()
    await button('保存设置').click()
    await button('关闭面板').click()
    await button('接着读').click()
    await page.locator('.reader.focused').waitFor()
    await page.keyboard.press('Escape')
    await button('加书签').click()
    await button('已加书签').waitFor()
    await button('返回书房').click()
    await button('进度同步').click()
    await page.getByText(/书摘已同步/).waitFor()
    const notes = [...documents.entries()].filter(([key]) => key.endsWith('.marks.json'))
    assert.equal(notes.length, 1)
    assert.equal(JSON.parse(notes[0][1].json).marks[0].kind, 'bookmark')
  }, secondProfile)
  console.log('老板键、阅读计时、分页、批注、WebDAV 增量同步和跨设备续读检查通过')
} finally {
  server.close()
  await rm(secondProfile, { recursive: true, force: true, maxRetries: 3 })
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}

await import('./smoke-migration.mjs')
