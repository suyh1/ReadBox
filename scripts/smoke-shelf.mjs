// The profile and book records are discarded when the browser closes.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { fileURLToPath } from 'node:url'

const server = process.env.READBOX_TEST_URL ? null : await preview({ preview: { host: '127.0.0.1', port: 0 } })
const origin = server?.resolvedUrls.local[0] ?? process.env.READBOX_TEST_URL
const browser = await chromium.launch({ channel: 'chrome' })
const errors = []
const page = await browser.newPage({ viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' })
const button = name => page.getByRole('button', { name, exact: true })
const click = name => button(name).click()
const books = page.locator('.book-card')
const selection = async () => {
  await click('选择')
  await page.locator('.bulk-tools input').check()
}
page.setDefaultTimeout(10000)
page.on('pageerror', error => errors.push(error.message))
try {
  await page.goto(origin)
  await button('开始试读').waitFor()
  await click('足迹')
  await button('设置每日阅读目标').waitFor()
  // Reserve the same bottom area as GeckoView with Android's three-button navigation.
  await page.locator('.library').evaluate(el => el.classList.add('android-library'))
  assert.ok(await page.evaluate(() => {
    const dock = document.querySelector('.destinations').getBoundingClientRect()
    return [...document.querySelectorAll('.goal-pill, .day-step button')].every(control => {
      const rect = control.getBoundingClientRect()
      return rect.top >= 0 && rect.bottom < dock.top &&
        control.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    })
  }))
  await page.locator('.library').evaluate(el => el.classList.remove('android-library'))
  await click('书架')
  // Keep desktop controls compact without shrinking the touch navigation.
  const measureShelf = () => page.evaluate(() => {
    const element = selector => document.querySelector(selector)
    const height = selector => element(selector).getBoundingClientRect().height
    return {
      title: parseFloat(getComputedStyle(element('.heading h1')).fontSize),
      text: parseFloat(getComputedStyle(element('.import-action')).fontSize),
      action: height('.import-action'),
      navigation: height('.destinations button'),
    }
  })
  const mobile = await measureShelf()
  assert.ok(mobile.navigation >= 44 && mobile.action >= 36 && mobile.action < mobile.navigation)
  await page.setViewportSize({ width: 1200, height: 800 })
  const desktop = await measureShelf()
  assert.ok(desktop.text >= 13 && desktop.text <= 14 && desktop.title <= 24)
  assert.ok(desktop.action >= 30 && desktop.action <= 36 && desktop.navigation <= 40)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  assert.ok((await measureShelf()).text >= mobile.text * 2)
  const sort = page.getByRole('combobox', { name: '书架排序' })
  assert.ok(await sort.evaluate(el => el.clientHeight >= parseFloat(getComputedStyle(el).lineHeight)))
  const search = page.getByRole('searchbox', { name: '搜索书名或作者' })
  assert.ok((await search.boundingBox()).width >= 100)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await page.locator('input[type=file]').setInputFiles([
    fileURLToPath(new URL('../src/assets/书页之间.epub', import.meta.url)),
    fileURLToPath(new URL('./fixtures/spreads.epub', import.meta.url)),
  ])
  await books.nth(1).waitFor()
  await click('关闭导入结果')
  await selection()
  await click('收藏')
  await button('选择').waitFor()
  await click('我的收藏')
  await click('未读')
  assert.equal(await books.count(), 2)
  await click('封面视图')
  await page.locator('.book-grid.layout-grid').waitFor()
  await selection()
  await click('移除')
  await click('确认移除')
  await page.getByText('书架还是空的').waitFor()
  await click('回收站')
  await click('全部恢复')
  await page.getByText(/回收站是空的/).waitFor()
  await click('关闭面板')
  await books.nth(1).waitFor()
  await click('列表视图')
  await page.keyboard.press('Control+f')
  await page.waitForFunction(() => document.activeElement?.id === 'shelf-search')
  await search.fill('书页之间')
  await button('清空搜索').waitFor()
  const field = await page.locator('.search').boundingBox()
  const sortField = await sort.boundingBox()
  assert.ok(Math.abs(field.height - sortField.height) < 1 && Math.abs(field.y - sortField.y) < 1)
  await click('书籍详情')
  const action = button('开始阅读')
  const rect = await action.boundingBox()
  assert.ok(rect && rect.y + rect.height < 640)
  await click('标记为已读完')
  await button('取消读完标记').waitFor()
  await click('关闭面板')
  await page.getByText('没有符合条件的书籍').waitFor()
  await page.waitForFunction(() => document.activeElement?.textContent.trim() === '未读')
  await click('书房')
  // Aim at the cover itself to catch a dead zone around the primary action.
  const cover = await page.locator('.feature-art .cover').boundingBox()
  await page.mouse.click(cover.x + cover.width / 2, cover.y + cover.height / 2)
  await page.locator('.reader.focused .page-info small').waitFor({ state: 'attached' })
  await page.keyboard.press('Escape')
  await click('返回书房')
  await button('接着读').waitFor()

  // Keep the two real books to exercise reading and back-navigation on the last
  // page. The synthetic records have no files and are only used for filtering.
  await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('readbox-library')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const database = open.result
      const tx = database.transaction('books', 'readwrite')
      tx.oncomplete = () => { database.close(); resolve() }
      tx.onabort = () => reject(tx.error)
      const store = tx.objectStore('books')
      const now = Date.now()
      for (let i = 0; i < 1998; i++) store.add({
        id: 'synthetic-' + i, title: '中文阅读样本 ' + i, author: '作者' + i % 10,
        added: now + i, lastRead: 0, favorite: false, chapter: '', progress: 0, cfi: '', marks: [],
      })
    }
  }))
  await page.goto(origin + '#shelf')
  await page.reload()
  await page.getByText('2000 本图书', { exact: true }).waitFor()
  const range = page.getByRole('combobox', { name: '跳到书架范围' })
  await sort.selectOption('导入时间')
  assert.equal(await books.count(), 48)
  await button('下一页').press('Enter')
  await page.locator('.book-main:focus').waitFor()
  assert.equal(await range.inputValue(), '2')
  await click('选择')
  await books.first().locator('.book-main').click()
  await click('下一页')
  await page.getByText('全选匹配项（1/2000）').waitFor()
  await page.locator('.bulk-tools input').check()
  await page.getByText('全选匹配项（2000/2000）').waitFor()
  await click('收藏')
  await button('选择').waitFor()
  await click('我的收藏')
  await page.getByText('匹配 2000 本，共 2000 本').waitFor()
  await search.fill('作者3')
  await page.getByText('匹配 200 本，共 2000 本').waitFor()
  assert.equal(await range.inputValue(), '1')
  assert.equal(await books.count(), 48)
  await search.fill('')
  await range.selectOption('42')
  assert.equal(await books.count(), 32)
  await click('足迹')
  await click('书架')
  assert.equal(await range.inputValue(), '42')
  const actual = page.locator('.book-main').filter({ hasText: '双栏测试' })
  const target = await actual.getAttribute('id')
  await actual.click()
  await page.locator('.reader.focused .page-info small').waitFor({ state: 'attached' })
  await page.keyboard.press('Escape')
  await click('返回书架')
  await page.waitForFunction(id => document.activeElement?.id === id, target)
  assert.equal(await range.inputValue(), '42')
  await sort.selectOption('书名')
  assert.equal(await range.inputValue(), '1')
  assert.deepEqual(errors, [])
  console.log('320px 书架、200% 搜索、批量收藏和恢复、筛选回焦、封面开书、2000 本分批渲染和跨页全选通过')
} finally {
  await browser.close()
  await server?.close()
}
