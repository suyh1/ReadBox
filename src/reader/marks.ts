import { getBook, updateBook, type Mark, type ShelfBook } from './library'

export interface MarkState {
  marks: Mark[]
  removed: string[]
}

function content(mark: Mark) {
  return JSON.stringify([mark.kind, mark.cfi, mark.chapter, mark.quote, mark.note])
}

// Independently upgraded copies of the same old note must acquire the same revision.
export async function versionedBook(id: string) {
  const book = await getBook(id)
  if (!book || book.marks.every(mark => mark.revision)) return book
  const revisions = new Map(await Promise.all(book.marks.filter(m => !m.revision).map(async mark => {
    const value = content(mark)
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
    return [value, Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')] as const
  })))
  await updateBook(id, current => {
    for (const mark of current.marks) mark.revision ??= revisions.get(content(mark))
  })
  return getBook(id)
}

export function markState(book: ShelfBook): MarkState {
  return { marks: book.marks, removed: book.removedRevisions || [] }
}

export function mergeMarks(a: MarkState, b: MarkState): MarkState {
  const removed = new Set([...a.removed, ...b.removed])
  const live = new Map<string, Mark>()
  for (const mark of [...a.marks, ...b.marks]) {
    const id = mark.revision!
    if (removed.has(id)) continue
    const existing = live.get(id)
    if (existing && content(existing) !== content(mark)) throw new Error('书摘版本标识与内容不一致。')
    live.set(id, mark)
  }
  return { marks: [...live.values()], removed: [...removed] }
}

export function sameMarks(a: MarkState, b: MarkState) {
  if (a.marks.length !== b.marks.length || a.removed.length !== b.removed.length) return false
  const live = new Set(b.marks.map(m => m.revision))
  const removed = new Set(b.removed)
  return a.marks.every(m => live.has(m.revision)) && a.removed.every(id => removed.has(id))
}

const validRevision = (id: unknown) => typeof id === 'string' && /^(?:[0-9a-f]{64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(id)

export function decodeMarks(body: string, id: string): MarkState {
  try {
    const doc = JSON.parse(body)
    if (doc.version !== 1 || doc.id !== id || !Array.isArray(doc.marks) || !Array.isArray(doc.removed) ||
        !doc.removed.every(validRevision)) throw new Error()
    const marks = doc.marks.map((m: Mark) => {
      const { revision, kind, cfi, chapter, quote, note } = m
      if (!validRevision(revision) || !['bookmark','highlight'].includes(kind) ||
          typeof cfi !== 'string' || !/^epubcfi\(.+\)$/.test(cfi) ||
          ![chapter, quote, note].every(value => typeof value === 'string')) throw new Error()
      const createdAt = m.createdAt && Number.isSafeInteger(m.createdAt) && m.createdAt > 0 && m.createdAt < 8640000000000000
        ? m.createdAt : undefined
      return { revision, kind, cfi, chapter, quote, note, createdAt }
    })
    return mergeMarks({ marks: [], removed: [] }, { marks, removed: doc.removed })
  } catch { throw new Error('云端书摘文件无效，已保留本机书摘。') }
}

export const markChanges = new EventTarget()
export interface MarkChange { id: string; marks: Mark[] }
export async function commitMarks(id: string, incoming: MarkState, cloud?: MarkState, current = () => true) {
  let updated: Mark[] | undefined
  await updateBook(id, book => {
    if (!current()) return
    const previous = markState(book)
    const merged = mergeMarks(previous, incoming)
    if (!sameMarks(previous, merged)) updated = merged.marks
    book.marks = merged.marks
    book.removedRevisions = merged.removed
    book.pendingMarks = !cloud || !sameMarks(merged, cloud)
  })
  if (updated) markChanges.dispatchEvent(new CustomEvent<MarkChange>('change', { detail: { id, marks: updated } }))
}

// Only supersede versions the editor actually saw, including when a sync finishes mid-edit.
export async function replaceMarks(id: string, seen: Mark[], replacements: Mark[]) {
  const marks = replacements.map(mark => ({ ...mark, createdAt: Date.now(), revision: crypto.randomUUID() }))
  await commitMarks(id, {
    removed: seen.map(m => m.revision!),
    marks,
  })
  return marks
}
