import type { Position } from '../../desktop/webdav.mjs'

export interface Mark {
  revision?: string
  kind: 'bookmark' | 'highlight'
  cfi: string
  chapter: string
  quote: string
  note: string
}

export interface ShelfBook {
  id: string
  title: string
  author: string
  cover?: Blob
  added: number
  lastRead: number
  favorite: boolean
  finished?: boolean
  cfi: string
  progress: number
  chapter: string
  readingMs?: number
  pendingPosition?: Position
  marks: Mark[]
  removedRevisions?: string[]
  pendingMarks?: boolean
}

export function readingState(book: ShelfBook) {
  if (book.finished ?? (book.progress === 100)) return '已读完'
  return book.lastRead ? '正在阅读' : '未读'
}

let database: Promise<IDBDatabase> | undefined
async function db() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('readbox-library', 3)
      request.onupgradeneeded = event => {
        if (event.oldVersion === 0) {
          request.result.createObjectStore('books', { keyPath: 'id' })
          request.result.createObjectStore('files')
        } else if (event.oldVersion === 1) {
          const cursor = request.transaction!.objectStore('books').openCursor()
          cursor.onsuccess = () => {
            const entry = cursor.result
            if (!entry) return
            const book: ShelfBook = entry.value
            if (book.cfi && book.lastRead) {
              const { id, cfi, chapter, progress, lastRead } = book
              book.pendingPosition = { id, cfi, chapter, progress, updated: lastRead }
              entry.update(book)
            }
            entry.continue()
          }
        }
        request.result.createObjectStore('readingDays', { keyPath: 'date' })
      }
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close()
          database = undefined
        }
        resolve(request.result)
      }
      request.onerror = () => reject(request.error)
    }).catch((error) => {
      database = undefined
      throw error
    })
  }
  return database
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function committed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error || new Error('保存失败'))
  })
}

export async function hasBook(id: string) {
  return !!(await result((await db()).transaction('books').objectStore('books').getKey(id)))
}

export async function listBooks(): Promise<ShelfBook[]> {
  return result((await db()).transaction('books').objectStore('books').getAll())
}

export async function getBook(id: string): Promise<ShelfBook | undefined> {
  return result((await db()).transaction('books').objectStore('books').get(id))
}

export interface ReadingDay {
  date: string
  ms: number
}

export async function readingDaysSince(date: string): Promise<ReadingDay[]> {
  const store = (await db()).transaction('readingDays').objectStore('readingDays')
  return result(store.getAll(IDBKeyRange.lowerBound(date)))
}

// Commit both counters together, including when two windows save simultaneously.
export async function saveReadingTime(id: string, days: Map<string, number>) {
  const tx = (await db()).transaction(['books', 'readingDays'], 'readwrite')
  const done = committed(tx)
  const books = tx.objectStore('books')
  const daily = tx.objectStore('readingDays')
  const request = books.get(id)
  let total = 0
  for (const [date, ms] of days) {
    total += ms
    const entry = daily.get(date)
    entry.onsuccess = () => daily.put({ date, ms: (entry.result?.ms || 0) + ms })
  }
  request.onsuccess = () => {
    const book: ShelfBook | undefined = request.result
    if (book) books.put({ ...book, readingMs: (book.readingMs || 0) + total })
  }
  await done
}

export async function readFile(id: string): Promise<Blob> {
  const file = await result((await db()).transaction('files').objectStore('files').get(id))
  if (!file) throw new Error('找不到书籍文件，请重新导入。')
  return file
}

export async function addBook(book: ShelfBook, file: Blob) {
  const tx = (await db()).transaction(['books', 'files'], 'readwrite')
  const done = committed(tx)
  const books = tx.objectStore('books')
  const exists = books.getKey(book.id)
  exists.onsuccess = () => {
    if (exists.result) return
    books.add(book)
    tx.objectStore('files').add(file, book.id)
  }
  await done
  return !exists.result
}

// Read and update in the same transaction so progress and notes cannot overwrite one another.
export async function updateBook(id: string, change: (record: ShelfBook) => void) {
  const tx = (await db()).transaction('books', 'readwrite')
  const done = committed(tx)
  const books = tx.objectStore('books')
  const request = books.get(id)
  request.onsuccess = () => {
    if (request.result) {
      change(request.result)
      books.put(request.result)
    }
  }
  await done
}

export async function removeBook(id: string) {
  const tx = (await db()).transaction(['books', 'files'], 'readwrite')
  const done = committed(tx)
  tx.objectStore('books').delete(id)
  tx.objectStore('files').delete(id)
  await done
}
