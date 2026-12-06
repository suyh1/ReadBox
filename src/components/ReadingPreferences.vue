<script setup lang="ts">
import { computed, ref } from 'vue'
import { defaults, marginSides, maxPageMargin, textStyles, typography, type ReaderPreferences } from '../reader/preferences'

const prefs = defineModel<ReaderPreferences>({ required: true })
const props = defineProps<{
  desktop: boolean; palettes: Record<string, string[]>; colors: string[]; excerpt: string[]
  chapter: string; reducedMotion: boolean
}>()
const styles = computed(() => textStyles(prefs.value))
const advanced = ref(false)
const fields = computed(() => typography.filter(field =>
  (advanced.value || field.key === 'font' || field.key === 'spacing') &&
  (props.desktop || (field.key !== 'width' && field.key !== 'margin'))))
// Show the thumb's value while dragging and repaginate once on release.
const draftMargins = ref({ ...prefs.value.pageMargins })
function resetMargins() {
  prefs.value.pageMargins = { ...defaults.pageMargins }
  draftMargins.value = { ...defaults.pageMargins }
}
function restoreTypography() {
  prefs.value.size = defaults.size
  for (const { key } of typography) prefs.value[key] = defaults[key]
  if (!props.desktop) resetMargins()
}
</script>
<template>
  <div v-if="excerpt.length" class="type-proof" aria-label="正文排版预览"
    :style="{ background: colors[0], color: colors[1] }">
    <small>{{ chapter }}</small>
    <div :style="{ ...styles.flow, fontSize: prefs.size + '%' }">
      <p v-for="(line, i) in excerpt" :key="i" :style="styles.paragraph">{{ line }}</p>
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
  </fieldset>
  <fieldset class="setting-list">
    <legend>文字排版</legend>
    <label class="setting-row size-row">字号
      <span><input v-model.number="prefs.size" aria-label="字号" type="range" min="75" max="180" step="5" />
        <output>{{ prefs.size }}%</output></span>
    </label>
    <label v-for="field in fields" :key="field.key" class="setting-row">{{ field.label }}
      <span class="value-picker"><select v-model="prefs[field.key]" :aria-label="field.label">
        <option v-for="choice in field.choices" :key="choice">{{ choice }}</option>
      </select></span>
    </label>
    <div class="type-actions">
      <button class="quiet" :aria-expanded="advanced" @click="advanced = !advanced">{{ advanced ? '收起精细排版' : '精细排版' }}</button>
      <button class="quiet" @click="restoreTypography">恢复默认排版</button>
    </div>
  </fieldset>
  <fieldset v-if="!desktop" class="setting-list page-margins">
    <legend>页边距</legend>
    <small>在屏幕安全区内增加留白，可避开摄像头和圆角。</small>
    <label v-for="side in marginSides" :key="side.key" class="setting-row size-row">{{ side.label }}
      <span><input v-model.number="draftMargins[side.key]" type="range" min="0" :max="maxPageMargin"
        :aria-label="side.label" :aria-valuetext="draftMargins[side.key] + ' 像素'"
        @change="prefs.pageMargins[side.key] = draftMargins[side.key]" />
        <output>{{ draftMargins[side.key] }} px</output></span>
    </label>
    <div class="type-actions"><button class="quiet" @click="resetMargins">恢复默认页边距</button></div>
  </fieldset>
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
  </fieldset>
</template>
