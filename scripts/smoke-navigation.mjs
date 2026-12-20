import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

// Run with node scripts/smoke-navigation.mjs. Use separate ephemeral browser
// contexts and a modified in-memory sample, never a person's library.
const root = fileURLToPath(new URL('../', import.meta.url))
const server = await createServer({
  root, logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
})
let browser
const errors = []
const first = '窗边的一页'
const second = '折角与余白'
const button = (page, name) => page.getByRole('button', { name, exact: true })
const chapter = (page, name) => page.waitForFunction(title =>
  document.querySelector('.chapter-readout b')?.textContent === title &&
  !document.querySelector('.reader-preview .primary:disabled,.return-position:disabled'), name)

async function newPage() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(server.resolvedUrls.local[0])
  await button(page, '开始试读').waitFor()
  return page
}

async function saved(page) {
  return page.evaluate(async () => {
    const { listBooks } = await import('/src/reader/library.ts')
    const [book] = await listBooks()
    return {
      cfi: book.cfi, progress: book.progress, chapter: book.chapter,
      finished: book.finished, pending: book.pendingPosition, lastRead: book.lastRead,
    }
  })
}

async function readAndLookUp() {
  const page = await newPage()
  const click = name => button(page, name).click()
  const dates = await page.evaluate(async () => {
    const { addInterval } = await import('/src/reader/reading-time.ts')
    const map = new Map()
    addInterval(map, new Date(2026, 11, 20, 0, 0, 2).getTime(), 5000)
    return Object.fromEntries(map)
  })
  assert.deepEqual(dates, { '2026-12-19': 3000, '2026-12-20': 2000 })
  await click('开始试读')
  await chapter(page, first)
  await page.keyboard.press('Escape')
  await click('加书签')
  await button(page, '已加书签').waitFor()
  // Two consecutive jumps have independently reversible positions.
  for (const name of [second, first]) {
    await click('目录')
    await click(name)
    await chapter(page, name)
  }
  for (const name of [second, first]) {
    await click('返回跳转前')
    await chapter(page, name)
  }
  assert.equal(await button(page, '返回跳转前').count(), 0)
  await page.keyboard.press('PageDown')
  await chapter(page, second)
  const before = await saved(page)
  assert.equal(before.progress, 33)
  assert.equal(before.pending.progress, 33)
  await click('返回书房')
  await click('书摘')
  await page.locator('.library-mark').first().click()
  await chapter(page, first)
  await button(page, '从这里接着读').waitFor()
  assert.deepEqual(await saved(page), before)
  await page.keyboard.press('Escape')
  await click('返回书摘')
  await page.locator('.library-mark').first().waitFor()
  assert.deepEqual(await saved(page), before)
  await page.locator('.library-mark').first().click()
  await chapter(page, first)
  await click('从这里接着读')
  const chosen = await saved(page)
  assert.equal(chosen.progress, 0)
  assert.equal(chosen.pending.progress, 0)
  assert.notEqual(chosen.cfi, before.cfi)
  await page.close()
}

async function scrollAndFind() {
  const page = await newPage()
  const click = name => button(page, name).click()
  const archive = await JSZip.loadAsync(await readFile(new URL('../src/assets/书页之间.epub', import.meta.url)))
  const source = await archive.file('c0.xhtml').async('string')
  const extra = Array.from({ length: 210 }, (_, i) => '<p>第' + i + '段 车票 · 用于验证长章的屏间定位。</p>').join('')
  archive.file('c0.xhtml', source.replace('</body>', extra + '</body>'))
  await page.evaluate(() => localStorage.setItem('reader-preferences', JSON.stringify({ flow: 'scrolled-doc' })))
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'long.epub', mimeType: 'application/epub+zip', buffer: await archive.generateAsync({ type: 'nodebuffer' }),
  })
  await chapter(page, first)
  const container = page.locator('.epub-container')
  const height = await container.evaluate(el => el.clientHeight)
  const top = () => container.evaluate(el => el.scrollTop)
  const screen = n => page.waitForFunction(i =>
    document.querySelector('.chapter-readout small')?.textContent.trim().startsWith(i + ' / '), n)
  await page.keyboard.press('PageDown')
  await screen(2)
  const offset = await top()
  assert.ok(offset > height / 2 && offset < height)
  await page.mouse.click(1140, 315)
  await screen(3)
  assert.equal(await top(), offset * 2)
  await page.keyboard.press('PageUp')
  await screen(2)
  assert.equal(await top(), offset)
  await chapter(page, first)
  await page.keyboard.press('Escape')
  await click('固定侧栏')
  await click('书内搜索')
  const sidebar = page.getByRole('complementary', { name: '常驻侧栏' })
  const matches = sidebar.locator('.entries button')
  await sidebar.getByLabel('搜索全书正文').fill('车票')
  await sidebar.locator('form button.primary').click()
  await button(page, '继续查找').waitFor()
  assert.equal(await matches.count(), 200)
  await click('继续查找')
  await sidebar.getByText('找到 212 处', { exact: true }).waitFor()
  assert.equal(await matches.count(), 212)
  assert.equal(await sidebar.locator('.entries mark').count(), 212)
  assert.match(await matches.nth(199).innerText(), /第199段/)
  assert.match(await matches.nth(200).innerText(), /第200段/)
  await button(sidebar, '目录').click()
  await button(sidebar, '搜索').click()
  assert.equal(await matches.count(), 212)
  const beforeLookup = await saved(page)
  await matches.nth(209).click()
  await page.locator('.reader-preview .primary:enabled').waitFor()
  await click('下一处')
  await chapter(page, second)
  assert.deepEqual(await saved(page), beforeLookup)
  await click('回到原位')
  await chapter(page, first)
  assert.deepEqual(await saved(page), beforeLookup)
  await page.close()
}

try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  await readAndLookUp()
  await scrollAndFind()
  assert.deepEqual(errors, [])
  console.log('已验证多次跳转、全库书摘查阅与续读、长章逐屏滚动及 212 条搜索结果。')
} finally {
  await browser?.close()
  await server.close()
}
