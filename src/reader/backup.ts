import JSZip from 'jszip'
import { fileId, hasBook, listBooks, readFile, restoreBatch, type ShelfBook } from './library'
import { decodeMarks, versionedBook } from './marks'
import { readPreferences, validatedPreferences } from './preferences'

const limit = 256 * 1024 * 1024
const invalid = '备份格式无效或文件不完整。请使用 ReadBox 导出的完整 ZIP。'
const tooLarge = '单份备份最多 256 MiB。请分批选择图书。'

// JSZip exposes the entry stream at runtime but omits it from JSZipObject's types.
// Bound the bytes actually decoded, including when the declared size is inaccurate.
function extract(entry: JSZip.JSZipObject, budget: number) {
  type Streamed = JSZip.JSZipObject & { internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array> }
  return new Promise<Blob>((resolve, reject) => {
    const chunks: Blob[] = []
    const stream = (entry as Streamed).internalStream('uint8array')
    stream.on('data', data => {
      budget -= data.byteLength
      if (budget < 0) {
        stream.pause()
        reject(new Error(tooLarge))
        return
      }
      chunks.push(new Blob([data as Uint8Array<ArrayBuffer>]))
    }).on('error', reject).on('end', () => resolve(new Blob(chunks))).resume()
  })
}

// Only export an allowlist. Credentials, per-server queues and local drafts must stay on the device.
function portable(book: ShelfBook) {
  const { id, title, author, added, lastRead, favorite, finished, cfi, progress, chapter, readingMs,
    marks, removedRevisions, sample } = book
  return { id, title, author, added, lastRead, favorite, finished, cfi, progress, chapter, readingMs,
    marks, removedRevisions, sample }
}

export async function pack(ids: string[], progress: (value: string) => void) {
  const zip = new JSZip()
  const selection = new Set(ids)
  const books = (await listBooks()).filter(book => selection.has(book.id))
  if (!books.length) throw new Error('请先选择要备份的书籍。')
  for (const [i, book] of books.entries()) {
    if (book.marks.some(m => !m.revision)) books[i] = await versionedBook(book.id) ?? book
  }
  const metadata = JSON.stringify({ format: 'ReadBox/1', books: books.map(portable), preferences: readPreferences(true) })
  let size = new Blob([metadata]).size
  if (size > 16 * 1024 * 1024) throw new Error('书摘较多，请分批备份。')
  zip.file('readbox.json', metadata)
  for (const [i, book] of books.entries()) {
    progress('正在打包 ' + (i + 1) + ' / ' + books.length + ' · ' + book.title)
    const file = await readFile(book.id)
    size += file.size + (book.cover?.size ?? 0)
    if (size > limit) throw new Error(tooLarge)
    zip.file('books/' + book.id + '.epub', file)
    if (book.cover) zip.file('covers/' + book.id, book.cover)
  }
  return zip.generateAsync({ type: 'blob', compression: 'STORE' })
}

function validNumber(n: number) {
  return Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER
}

function validateBook(record: ShelfBook): ShelfBook {
  const book = portable(record)
  if (!/^[a-f0-9]{64}$/.test(book.id) || ![book.title, book.author, book.cfi, book.chapter].every(s => typeof s === 'string') ||
      ![book.lastRead, book.added, book.progress, book.readingMs ?? 0].every(validNumber) || book.progress > 100 ||
      (book.cfi && !/^epubcfi\(.+\)$/.test(book.cfi))) throw new Error(invalid)
  const { marks, removed } = decodeMarks(JSON.stringify({ version: 1, id: book.id, marks: book.marks,
    removed: book.removedRevisions ?? [] }), book.id)
  return { ...book, marks, removedRevisions: removed, sample: book.sample === true, favorite: book.favorite === true,
    finished: book.finished === true || (book.finished === undefined && book.progress === 100) }
}

export async function inspectBackup(file: File) {
  if (file.size > limit + 8 * 1024 * 1024) throw new Error(tooLarge)
  const zip = await JSZip.loadAsync(file)
  const manifest = zip.file('readbox.json')
  if (!manifest) throw new Error(invalid)
  const metadata = await extract(manifest, 16 * 1024 * 1024)
  const data = JSON.parse(await metadata.text())
  if (data?.format !== 'ReadBox/1' || !Array.isArray(data.books)) throw new Error(invalid)
  const preferences = validatedPreferences(data.preferences, true)
  const books: ShelfBook[] = []
  const seen = new Set<string>()
  let missing = 0, duplicates = 0
  for (const record of data.books) {
    const book = validateBook(record)
    if (seen.has(book.id) || await hasBook(book.id)) duplicates++
    else if (!zip.file('books/' + book.id + '.epub')) missing++
    else books.push(book)
    seen.add(book.id)
  }
  async function apply(progress: (value: string) => void) {
    let size = metadata.size
    const entries = []
    for (const [i, book] of books.entries()) {
      progress('核对原书 ' + (i + 1) + ' / ' + books.length + ' · ' + book.title)
      const content = await extract(zip.file('books/' + book.id + '.epub')!, limit - size)
      if (book.id !== await fileId(content)) throw new Error('《' + book.title + '》文件不匹配，已停止恢复。')
      const art = zip.file('covers/' + book.id)
      const cover = art ? await extract(art, limit - size - content.size) : undefined
      size += content.size + (cover?.size ?? 0)
      if (size > limit) throw new Error(tooLarge)
      entries.push({ book: { ...book, cover }, file: content })
    }
    await restoreBatch(entries)
  }
  return { books, missing, duplicates, preferences, apply }
}
