<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from 'vue'
const props = defineProps<{ title: string; cover?: Blob }>()
const url = ref('')
const swatch = computed(() => {
  const palette = ['#ab643e', '#566b85', '#497372', '#865769', '#877239', '#55517a']
  let index = 0
  for (const char of props.title) index = (index * 31 + char.charCodeAt(0)) % palette.length
  return palette[index]
})
watch(
  () => props.cover,
  (cover) => {
    if (url.value) URL.revokeObjectURL(url.value)
    url.value = cover ? URL.createObjectURL(cover) : ''
  },
  { immediate: true },
)
function clearCover() {
  URL.revokeObjectURL(url.value)
  url.value = ''
}
onUnmounted(() => {
  if (url.value) URL.revokeObjectURL(url.value)
})
</script>
<template>
  <span class="cover" aria-hidden="true" :style="{ '--cover-accent': swatch }">
    <img v-if="url" :src="url" alt="" loading="lazy" decoding="async" @error="clearCover" />
    <b v-else>{{ title }}</b>
  </span>
</template>
