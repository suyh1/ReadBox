export const marginSides = [
  { key: 'top', label: '上边距' }, { key: 'bottom', label: '下边距' },
  { key: 'left', label: '左边距' }, { key: 'right', label: '右边距' },
] as const
export const maxPageMargin = 80
export function horizontalMargin(preset: string) {
  return preset === '紧凑' ? 0 : preset === '宽松' ? 18 : 6
}
export const defaults = {
  theme: '跟随系统', width: '标准', size: 100, font: '书籍原样', spacing: '原书',
  paragraph: '原书', tracking: '原书', indent: '原书', align: '原书', margin: '标准',
  flow: 'paginated', animation: '淡入淡出',
  pageMargins: { top: 4, bottom: 4, left: 6, right: 6 },
}
export type ReaderPreferences = typeof defaults

export const typography = [
  { key: 'font', label: '正文字体', choices: ['书籍原样', '宋体', '黑体'] },
  { key: 'spacing', label: '行距', choices: ['原书', '紧凑', '标准', '舒展'] },
  { key: 'paragraph', label: '段间距', choices: ['原书', '无', '半行', '一行'] },
  { key: 'tracking', label: '字间距', choices: ['原书', '标准', '略宽', '宽松'] },
  { key: 'indent', label: '首行缩进', choices: ['原书', '无', '两字'] },
  { key: 'align', label: '正文对齐', choices: ['原书', '起始对齐', '两端对齐'] },
  { key: 'margin', label: '左右留白', choices: ['紧凑', '标准', '宽松'] },
  { key: 'width', label: '版心宽度', choices: ['窄幅', '标准', '宽幅'] },
] as const

export function readPreferences(desktop: boolean): ReaderPreferences {
  try {
    return validatedPreferences(JSON.parse(localStorage.getItem('reader-preferences') || '{}'), desktop)
  } catch {
    return validatedPreferences({}, desktop)
  }
}

export function validatedPreferences(saved: Partial<ReaderPreferences>, desktop: boolean): ReaderPreferences {
  const prefs = { ...defaults, pageMargins: { ...defaults.pageMargins } }
  if (saved) {
    for (const { key, choices } of typography) {
      const value = saved[key]
      if (value && (choices as readonly string[]).includes(value)) prefs[key] = value
    }
    prefs.pageMargins.left = prefs.pageMargins.right = horizontalMargin(prefs.margin)
    for (const { key } of marginSides) {
      const value = saved.pageMargins?.[key]
      if (typeof value === 'number' && Number.isFinite(value)) prefs.pageMargins[key] = Math.max(0, Math.min(maxPageMargin, Math.round(value)))
    }
    if (saved.theme && ['跟随系统', '纸白', '暖纸', '夜读'].includes(saved.theme)) prefs.theme = saved.theme
    if (saved.animation && ['无动画', '淡入淡出', '横向揭页'].includes(saved.animation)) prefs.animation = saved.animation
    if (saved.flow === 'scrolled-doc' || (desktop && saved.flow === 'two-page')) prefs.flow = saved.flow
    if (typeof saved.size === 'number' && Number.isFinite(saved.size)) prefs.size = Math.max(75, Math.min(180, saved.size))
  }
  return prefs
}

export function textStyles(p: ReaderPreferences) {
  const flow: Record<string, string> = {}
  const paragraph: Record<string, string> = {}
  if (p.font !== '书籍原样') flow['font-family'] = p.font === '宋体' ? 'serif' : 'sans-serif'
  if (p.spacing !== '原书') flow['line-height'] = p.spacing === '紧凑' ? '1.55' : p.spacing === '标准' ? '1.75' : '1.95'
  if (p.tracking !== '原书') flow['letter-spacing'] = p.tracking === '略宽' ? '.04em' : p.tracking === '宽松' ? '.08em' : 'normal'
  if (p.paragraph !== '原书') paragraph['margin-block'] = '0 ' + (p.paragraph === '一行' ? '1lh' : p.paragraph === '半行' ? '.5lh' : '0')
  if (p.indent !== '原书') paragraph['text-indent'] = p.indent === '两字' ? '2em' : '0'
  if (p.align !== '原书') paragraph['text-align'] = p.align === '两端对齐' ? 'justify' : 'start'
  return { flow, paragraph }
}
