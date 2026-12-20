<script setup lang="ts">
import { computed, ref } from 'vue'
import { defaults, marginSides, maxPageMargin, textStyles, typography, type ReaderPreferences } from '../reader/preferences'

const prefs = defineModel<ReaderPreferences>({ required: true })
defineEmits<{ inspect: [] }>()
const props = defineProps<{
  desktop: boolean; palettes: Record<string, string[]>; colors: string[]; excerpt: string[]
  chapter: string; reducedMotion: boolean; theme: string; pageWidth: number; pageHeight: number
}>()
const draftSize = ref(prefs.value.size)
const styles = computed(() => textStyles(prefs.value))
const advanced = ref(false)
const preview = ref(true)
const previous = ref<ReaderPreferences>()
const fields = computed(() => typography.filter(field =>
  (advanced.value || field.key === 'font' || field.key === 'spacing') &&
  (props.desktop || (field.key !== 'width' && field.key !== 'margin'))))
// Show the thumb's value while dragging and repaginate once on release.
const draftMargins = ref({ ...prefs.value.pageMargins })
const pairedHorizontal = ref(false)
const pairedVertical = ref(false)
type Side = keyof ReaderPreferences['pageMargins']
const opposite: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }
function applyMargin(key: Side, delta = 0) {
  const value = Math.min(maxPageMargin, Math.max(0, draftMargins.value[key] + delta))
  prefs.value.pageMargins[key] = draftMargins.value[key] = value
  if (key === 'left' || key === 'right' ? pairedHorizontal.value : pairedVertical.value)
    prefs.value.pageMargins[opposite[key]] = draftMargins.value[opposite[key]] = value
}
const changed = computed(() => typography.filter(({ key }) =>
  !['font','spacing'].includes(key) && (props.desktop || !['width','margin'].includes(key)) && prefs.value[key] !== defaults[key]).length)
const lineSpacing = { 紧凑: '1.55', 标准: '1.75', 舒展: '1.95' } as Record<string, string>
const lines = computed(() => Math.floor(props.pageHeight / (Number(lineSpacing[prefs.value.spacing] || 1.6) * 16 * prefs.value.size / 100)))
function resetMargins() {
  remember()
  prefs.value.pageMargins = { ...defaults.pageMargins }
  draftMargins.value = { ...defaults.pageMargins }
}
function remember() {
  previous.value = { ...prefs.value, pageMargins: { ...prefs.value.pageMargins } }
}
function undo() {
  const restored = previous.value
  if (!restored) return
  draftSize.value = restored.size
  draftMargins.value = { ...restored.pageMargins }
  prefs.value = restored
  previous.value = undefined
}
function resize(delta: number) {
  draftSize.value = Math.min(180, Math.max(75, draftSize.value + delta))
  prefs.value.size = draftSize.value
}
function restoreTypography() {
  remember()
  draftSize.value = defaults.size
  prefs.value.size = defaults.size
  for (const { key } of typography) {
    if (key !== 'width' && key !== 'margin') prefs.value[key] = defaults[key]
  }
}
</script>
<template>
  <div class="preferences-scope"><small>本机所有书 · 自动保存</small>
    <button class="quiet" @click="$emit('inspect')">看实际页面</button>
    <button class="quiet" :aria-expanded="preview" @click="preview = !preview">{{ preview ? '收起预览' : '展开预览' }}</button>
  </div>
  <div v-if="preview" class="type-proof" aria-label="正文排版预览"
    :style="{ background: colors[0], color: colors[1] }">
    <small>{{ excerpt.length ? chapter : '示例文字' }} · 排版示例</small>
    <div :style="{ ...styles.flow, fontSize: draftSize + '%' }">
      <p v-for="(line, i) in (excerpt.length ? excerpt.slice(0, advanced ? 2 : 1) : ['轻轻翻开书页，在字里行间停留。'])" :key="i" :style="styles.paragraph">{{ line }}</p>
    </div>
  </div>
  <fieldset class="paper-choices">
    <legend>纸张</legend>
    <div class="paper-options">
      <button v-for="name in ['跟随系统', ...Object.keys(palettes)]" :key="name"
        :aria-pressed="prefs.theme === name" @click="prefs.theme = name">
        <span class="paper-swatch" aria-hidden="true" :style="{ background: palettes[name]?.[0] }"></span>{{ name }}
      </button>
    </div>
    <small v-if="prefs.theme === '跟随系统'">当前纸张 · {{ theme }}</small>
  </fieldset>
  <fieldset class="setting-list">
    <legend>文字排版</legend>
    <div class="size-control">
      <button class="quiet" aria-label="缩小字号" :disabled="draftSize <= 75" @click="resize(-5)">A−</button>
      <input v-model.number="draftSize" aria-label="字号" type="range" min="75" max="180" step="5"
        @change="prefs.size = draftSize" :aria-valuetext="draftSize + '%'" />
      <button class="quiet size-value" aria-label="恢复字号到 100%" @click="resize(100 - draftSize)">{{ draftSize }}%</button>
      <button class="quiet" aria-label="放大字号" :disabled="draftSize >= 180" @click="resize(5)">A+</button>
    </div>
    <label v-for="field in fields" :key="field.key" class="setting-row">{{ field.label }}
      <span class="value-picker"><select v-model="prefs[field.key]" :aria-label="field.label">
        <option v-for="choice in field.choices" :key="choice" :value="choice">{{ choice === '宋体' ? '系统衬线' : choice === '黑体' ? '系统无衬线' : field.key === 'spacing' && lineSpacing[choice] ? choice + ' ×' + lineSpacing[choice] : choice }}</option>
      </select></span>
    </label>
    <div class="type-actions">
      <button class="quiet" :aria-label="advanced ? '收起精细排版' : '精细排版'" :aria-expanded="advanced" @click="advanced = !advanced">{{ advanced ? '收起精细排版' : '精细排版' }}<small v-if="changed">已改 {{ changed }} 项</small></button>
      <button class="quiet" @click="restoreTypography">恢复默认文字</button>
    </div>
    <template v-if="desktop && advanced">
      <small>版心限制每栏最大宽度。左右留白在版心内，当前正文可用宽度 {{ pageWidth }} px。</small>
      <button class="quiet" @click="remember(); prefs.width = defaults.width; prefs.margin = defaults.margin">恢复版心与留白</button>
    </template>
  </fieldset>
  <fieldset v-if="!desktop" class="setting-list page-margins">
    <legend>页边距</legend>
    <small>在屏幕安全区内增加留白，可避开摄像头和圆角。</small>
    <div class="pairs">
      <label><input type="checkbox" v-model="pairedHorizontal" />左右联动</label>
      <label><input type="checkbox" v-model="pairedVertical" />上下联动</label>
    </div>
    <div v-for="side in marginSides" :key="side.key" class="size-row">
      <div>{{ side.label }} · {{ draftMargins[side.key] }} px</div>
      <div class="size-control">
        <button class="quiet" :aria-label="'减小' + side.label" @click="applyMargin(side.key,-1)">−</button>
        <input v-model.number="draftMargins[side.key]" type="range" min="0" :max="maxPageMargin"
        :aria-label="side.label" :aria-valuetext="draftMargins[side.key] + ' 像素'"
        @change="applyMargin(side.key)" />
        <button class="quiet" :aria-label="'增大' + side.label" @click="applyMargin(side.key,1)">+</button>
      </div>
    </div>
    <small>可用区域 {{ pageWidth }} × {{ pageHeight }} px，按常规正文估算每屏约 {{ lines }} 行。</small>
    <div class="type-actions"><button class="quiet" @click="resetMargins">恢复默认页边距</button></div>
    <small v-if="draftMargins.left + draftMargins.right > 100">左右留白较大，窄屏上每行可显示的文字会减少。</small>
  </fieldset>
  <button v-if="previous" @click="undo">撤销重置，回到重置前排版</button>
  <fieldset class="setting-list">
    <legend>翻页</legend>
    <label class="setting-row">阅读方式
      <span class="value-picker"><select v-model="prefs.flow" aria-label="阅读方式">
        <option value="paginated">{{ desktop ? '单栏分页' : '左右分页' }}</option>
        <option v-if="desktop" value="two-page">双栏分页</option>
        <option value="scrolled-doc">章节内滚动</option>
      </select></span>
    </label>
    <label v-if="prefs.flow !== 'scrolled-doc'" class="setting-row">翻页动画
      <span class="value-picker"><select v-model="prefs.animation" aria-label="翻页动画" :disabled="reducedMotion">
        <option>无动画</option><option>淡入淡出</option><option>横向揭页</option>
      </select></span>
    </label>
    <small v-if="reducedMotion && prefs.flow !== 'scrolled-doc'">系统已开启减少动效，翻页将直接切换。</small>
    <small v-if="prefs.flow === 'scrolled-doc'">上下滚动阅读。按 Page Down 移动一屏，到章末再换章。</small>
  </fieldset>
</template>
<style scoped>
.size-control, .preferences-scope { display: flex; align-items: center; justify-content: space-between; gap: 4px; flex-wrap: wrap; }
.preferences-scope { color: var(--muted); }
.preferences-scope button { margin: 0; font-size: var(--ui-meta); padding-inline: 5px; }
.size-control input { width: 0; min-width: 48px; flex: 1; padding: 0; accent-color: var(--accent); }
.size-control button { min-width: var(--hit-size); min-height: var(--hit-size); margin: 0; padding: 0; color: var(--accent); font-weight: 600; }
.size-control .size-value { font-size: var(--ui-meta); font-variant-numeric: tabular-nums; }
.pairs, .pairs label { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-height: var(--hit-size); margin: 0; font-size: var(--ui-meta); }
.pairs { column-gap: 14px; }
.pairs input { width: var(--icon-size); height: var(--icon-size); margin: 0; }
.size-row { padding-top: 5px; font-size: var(--ui-meta); font-variant-numeric: tabular-nums; }
.setting-row { grid-template-columns: minmax(4em, auto) minmax(0, 1fr); }
.setting-row .value-picker { justify-self: end; max-width: 100%; }
.setting-row select { width: 100%; text-overflow: ellipsis; }
.type-actions { flex-wrap: wrap; row-gap: 0; }
.type-actions button { margin: 0; flex-wrap: wrap; }
</style>
