import { computed, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import { EpubCFI, type Contents, type Location, type Rendition } from 'epubjs'
import { replaceMarks, type MarkChange } from './marks'
import { canSync, davConfig, scheduleUpload } from './sync'
import type { Mark, ShelfBook } from './library'

type Passage = Pick<Mark, 'cfi' | 'quote' | 'chapter'>
interface Draft { passage: Passage; base?: Mark; text: string }
interface NotebookOptions {
  record: ShelfBook
  location: Ref<Location | undefined>
  selection: Ref<Passage | undefined>
  marks: Ref<Mark[]>
  chapter: Ref<string>
  panel: Ref<string>
  status: Ref<string>
  getRendition: () => Rendition | undefined
  show: (name: string) => void
  close: () => void
  clear: () => void
  disposed: () => boolean
}

export function useNotebook(o: NotebookOptions) {
  const { record, marks, selection, panel } = o
  const cfi = new EpubCFI()
  function compare(a: string, b: string) {
    try { return cfi.compare(a, b) } catch { return a.localeCompare(b) }
  }
  const pageBookmarks = computed(() => {
    const loc = o.location.value
    return !loc ? [] : marks.value.filter(m => m.kind === 'bookmark' &&
      (m.cfi === loc.start.cfi || (compare(m.cfi, loc.start.cfi) >= 0 && compare(m.cfi, loc.end.cfi) < 0)))
  })
  const saving = ref(false)
  const error = ref('')
  const feedback = ref('')
  const draftKey = 'readbox-drafts-' + record.id
  const drafts = ref<Draft[]>([])
  const draftWarning = ref('')
  const draftBase = shallowRef<Mark>()
  const note = ref('')
  let session = 0
  try {
    const list = JSON.parse(localStorage.getItem(draftKey) || '[]')
    if (Array.isArray(list)) drafts.value = list.filter(d => d?.passage?.cfi && typeof d.text === 'string')
  } catch { draftWarning.value = '本机草稿无法读取。' }
  const sameDraft = (draft: Draft) => draft.passage.cfi === selection.value?.cfi &&
    draft.base?.revision === draftBase.value?.revision
  function writeDrafts() {
    try {
      if (drafts.value.length) localStorage.setItem(draftKey, JSON.stringify(drafts.value))
      else localStorage.removeItem(draftKey)
      draftWarning.value = ''
    } catch { draftWarning.value = '草稿只在本次阅读中保留。请先保存或复制文字。' }
  }
  function input(text: string) {
    if (!selection.value) return
    note.value = text
    drafts.value = drafts.value.filter(d => !sameDraft(d))
    if (text !== (draftBase.value?.note ?? '')) {
      drafts.value.unshift({ passage: selection.value, base: draftBase.value, text })
    }
    writeDrafts()
  }
  function edit(passage: Passage, base?: Mark) {
    session++
    const { cfi, chapter, quote } = passage
    selection.value = { cfi, chapter, quote }
    draftBase.value = base
    error.value = ''
    note.value = drafts.value.find(sameDraft)?.text ?? base?.note ?? ''
    o.show('写笔记')
  }
  function discard() {
    input(draftBase.value?.note ?? '')
    o.clear()
    o.close()
  }
  const undoInfo = shallowRef<{ added: Mark[]; removed: Mark[] }>()
  async function commit(seen: Mark[], next: Mark[], action: string, undo = false) {
    if (saving.value) return false
    saving.value = true
    error.value = feedback.value = ''
    try {
      const added = await replaceMarks(record.id, seen, next)
      scheduleUpload(o.disposed() ? 'leave' : 'interval')
      const config = davConfig.value
      feedback.value = action + (config?.syncMarks && canSync(config, record.id) ? ' · 待同步' : ' · 仅本机')
      o.status.value = feedback.value
      undoInfo.value = undo ? undefined : { added, removed: seen }
      return true
    } catch {
      error.value = o.status.value = '保存失败。请检查可用空间并重试，或复制文字。'
      return false
    } finally { saving.value = false }
  }
  async function undo() {
    const last = undoInfo.value
    if (last) await commit(last.added, last.removed, '已撤销', true)
  }
  const siblings = (m: Mark) => marks.value.filter(v => v.kind === m.kind && v.cfi === m.cfi)
  const comparison = shallowRef<Mark[]>([])
  const mergedText = ref('')
  const chosen = ref(-1)
  function review(m: Mark) {
    comparison.value = siblings(m).map(v => ({ ...v }))
    chosen.value = -1
    mergedText.value = comparison.value.map(v => v.note).filter(Boolean).join('\n\n')
    error.value = ''
    o.show('对比版本')
  }
  const comparisonChanged = computed(() => {
    const before = comparison.value
    if (!before.length) return true
    const live = siblings(before[0])
    return live.length !== before.length || live.some(m => !before.some(v => v.revision === m.revision))
  })
  async function resolve() {
    if (comparisonChanged.value || chosen.value === -1) return
    const seen = comparison.value
    const keep = chosen.value === -2 ? { ...seen[0], note: mergedText.value } : seen[chosen.value]
    if (await commit(seen, [keep], '已处理版本') && panel.value === '对比版本') o.show('书摘')
  }
  function selectionMarks() {
    return marks.value.filter(m => m.kind === 'highlight' && m.cfi === selection.value?.cfi)
  }
  function write() {
    if (!selection.value) return
    const group = selectionMarks()
    if (group.length > 1) review(group[0])
    else edit(selection.value, group[0])
  }
  async function save(withNote: boolean) {
    const passage = selection.value
    if (!passage) return
    const group = selectionMarks()
    if (!withNote && group.length) {
      if (group.length > 1) review(group[0])
      else edit(group[0], group[0])
      return
    }
    const base = withNote ? draftBase.value : undefined
    const start = session
    const value = withNote ? note.value : ''
    const mark: Mark = { ...passage, kind: 'highlight', note: value }
    if (!await commit(base ? [base] : [], [mark], withNote ? '笔记已保存' : '已划线')) return
    if (withNote) {
      drafts.value = drafts.value.filter(d => !(d.passage.cfi === passage.cfi &&
        d.base?.revision === base?.revision && d.text === value))
      writeDrafts()
    }
    if (session !== start || selection.value !== passage) return
    o.clear()
    if (panel.value === '写笔记') o.close()
  }
  function bookmark() {
    const loc = o.location.value
    if (!loc) return
    const here = pageBookmarks.value
    if (here.length > 1) {
      kind.value = '书签'
      query.value = ''
      o.show('书摘')
      return
    }
    if (here.length) return commit(here, [], '已移除书签')
    const content = (o.getRendition()?.getContents() as Contents[] | undefined)?.find(c => c.sectionIndex === loc.start.index)
    let quote = ''
    try { quote = content?.range(loc.start.cfi)?.startContainer.textContent?.trim().slice(0, 65) || '' }
    catch { /* Keep an exact bookmark even without surrounding text. */ }
    return commit([], [{ kind: 'bookmark', cfi: loc.start.cfi, chapter: o.chapter.value, quote, note: '' }], '已加书签')
  }
  function highlight(mark: Mark) {
    o.getRendition()?.annotations.highlight(mark.cfi, {}, () => {
      const versions = siblings(mark)
      if (versions.length > 1) review(versions[0])
      else if (versions.length) {
        active.value = versions[0]
        o.show('查看划线')
      }
    }, 'readbox-highlight', { fill: '#d6aa42', 'fill-opacity': '0.45' })
  }
  function receiveMarks(event: Event) {
    const { id, marks: updated } = (event as CustomEvent<MarkChange>).detail
    if (id !== record.id || o.disposed()) return
    const previous = new Set(marks.value.filter(m => m.kind === 'highlight').map(m => m.cfi))
    const next = new Map(updated.filter(m => m.kind === 'highlight').map(m => [m.cfi, m]))
    for (const anchor of previous) if (!next.has(anchor)) o.getRendition()?.annotations.remove(anchor, 'highlight')
    marks.value = updated
    for (const [anchor, m] of next) if (!previous.has(anchor)) highlight(m)
  }
  const active = shallowRef<Mark>()
  const query = ref('')
  const kind = ref('全部')
  const currentChapter = ref(false)
  const order = ref('原文顺序')
  const limit = ref(50)
  watch([query, kind, order, currentChapter], () => { limit.value = 50 })
  const matching = computed(() => {
    const term = query.value.trim().toLocaleLowerCase()
    return marks.value.filter(m => {
      if (currentChapter.value && m.chapter !== o.chapter.value) return false
      return !term || [m.quote, m.note, m.chapter].some(v => v.toLocaleLowerCase().includes(term))
    })
  })
  const conflicts = computed(() => {
    const seen = new Set<string>(), keys = new Set<string>()
    for (const m of marks.value) {
      const key = m.kind + m.cfi
      if (seen.has(key)) keys.add(key)
      seen.add(key)
    }
    return keys
  })
  const filters = computed(() => {
    const items: Record<string, Mark[]> = {
      全部: matching.value,
      书签: matching.value.filter(m => m.kind === 'bookmark'),
      划线: matching.value.filter(m => m.kind === 'highlight'),
      含笔记: matching.value.filter(m => m.note.trim()),
    }
    if (conflicts.value.size) items['待对比'] = matching.value.filter(m => conflicts.value.has(m.kind + m.cfi))
    return items
  })
  watch(conflicts, keys => { if (!keys.size && kind.value === '待对比') kind.value = '全部' })
  const visible = computed(() => [...(filters.value[kind.value] ?? [])].sort((a, b) =>
    order.value === '最近修改' ? (b.createdAt || 0) - (a.createdAt || 0) : compare(a.cfi, b.cfi)))
  const changedBase = computed(() => !!draftBase.value && !marks.value.some(m => m.revision === draftBase.value?.revision))
  const copyText = ref('')
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      o.status.value = feedback.value = '已复制'
    } catch {
      copyText.value = value
      o.show('复制文字')
    }
  }
  function exportNotes(list: Mark[], action: 'copy' | 'download' | 'preview') {
    const text = ['# ' + record.title, record.author, '本次导出 ' + list.length + ' 条书摘', ...list.map(m => [
      '## ' + m.chapter + (m.kind === 'bookmark' ? ' · 书签' : '') +
        (conflicts.value.has(m.kind + m.cfi) ? ' · 待对比版本 ' + m.revision : ''),
      m.quote && '> ' + m.quote.replace(/\r?\n/g, '\n> '), m.note,
      '位置 `' + m.cfi + '`',
    ].filter(Boolean).join('\n\n'))].join('\n\n')
    if (action === 'copy') return copy(text)
    if (action === 'preview') {
      copyText.value = text
      o.show('复制文字')
      return
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
    link.download = record.title.replace(/[\\/:*?"<>|]/g, '_') + '-书摘.md'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 10000)
    feedback.value = '已生成 ' + list.length + ' 条书摘的 Markdown 文件'
  }
  return reactive({ drafts, note, draftWarning, write, edit, input, discard, save,
    saving, error, feedback, commit, undoInfo, undo, comparison, chosen, mergedText,
    comparisonChanged, review, resolve, active, query, kind, order, visible, limit, conflicts, filters,
    changedBase, currentChapter, editingNote: computed(() => !!draftBase.value?.note),
    copy, copyText, exportNotes, bookmark, pageBookmarks, highlight, receiveMarks,
    draftSaved: computed(() => drafts.value.some(sameDraft)) })
}
export type Notebook = ReturnType<typeof useNotebook>
