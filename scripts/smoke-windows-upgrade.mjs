import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'
import storage from '../desktop/data-directory.cjs'

// Run on a disposable Windows runner: both installers use the real ReadBox registry keys.
assert.equal(process.env.GITHUB_ACTIONS, 'true')
const [legacy, installer] = process.argv.slice(2)
const temp = await mkdtemp(path.join(process.env.RUNNER_TEMP, 'readbox-upgrade-'))
const install = path.join(temp, 'Program Files', 'ReadBox')
const profile = path.join(temp, 'profile')
const parent = path.join(install, 'data')
const fixture = fileURLToPath(new URL('./fixtures/spreads.epub', import.meta.url))
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

function installVersion(file) {
  // NSIS requires /D= to be last and unquoted even for paths containing spaces.
  execFileSync(file, ['/S', '/D=' + install], { windowsVerbatimArguments: true, timeout: 180_000 })
}

async function openLibrary(expectedVersion, populate) {
  const app = await electron.launch({
    executablePath: path.join(install, 'readbox.exe'), args: ['--user-data-dir=' + profile],
  })
  try {
    assert.equal(await app.evaluate(({ app }) => app.getVersion()), expectedVersion)
    const page = await app.firstWindow()
    await page.locator('#ready').waitFor()
    assert.equal(await page.evaluate(() => window.readbox.dataDirectory()), path.join(parent, 'ReadBox'))
    if (populate) {
      await page.locator('input[type=file]').setInputFiles(fixture)
      await page.frameLocator('iframe').locator('p').first().waitFor()
      await page.getByRole('button', { name: '加书签', exact: true }).click()
    } else {
      await page.getByRole('button', { name: '接着读' }).click()
      await page.frameLocator('iframe').locator('p').first().waitFor()
      await page.keyboard.press('Escape')
    }
    await page.getByRole('button', { name: '已加书签' }).waitFor()
  } finally {
    await app.close()
  }
}

installVersion(legacy)
await mkdir(profile)
await mkdir(parent)
storage.dataDirectory(profile).schedule(parent)
await openLibrary('0.1.10', true)
const extra = path.join(install, 'resources', '用户文件.txt')
await writeFile(extra, '与程序文件同目录')
for (let pass = 0; pass < 2; pass++) {
  installVersion(installer)
  assert.equal(await readFile(extra, 'utf8'), '与程序文件同目录')
  await openLibrary(version, false)
}
console.log('旧版升级及再次覆盖安装后，原目录中的 EPUB 和书签均可打开。')
