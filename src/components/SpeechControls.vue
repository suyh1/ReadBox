<script setup lang="ts">
import { Pause, Play, Square } from '@lucide/vue'
import type { SpeechPlayer } from '../reader/speech'
defineProps<{ player: SpeechPlayer; compact?: boolean; current?: string }>()
defineEmits<{ open: []; return: [] }>()
</script>
<template>
  <div v-if="compact && player.playing" class="speech-bar" aria-label="朗读控制">
    <button class="quiet" @click="$emit('open')"><span>{{ player.sentence }}</span></button>
    <button class="icon" :aria-label="player.paused ? '继续朗读' : '暂停朗读'" @click="player.toggle"><Play v-if="player.paused" /><Pause v-else /></button>
    <button class="icon" aria-label="停止朗读" @click="player.stop"><Square /></button>
  </div>
  <div v-else-if="!compact" class="speech-controls">
    <small>只使用系统离线语音。读到本章末尾或切换章节时停止。</small>
    <template v-if="player.voices.length">
      <label>声音<select v-model="player.choice" aria-label="朗读声音">
        <option value="">按书籍语言自动选择</option>
        <option v-for="voice in player.voices" :key="voice.voiceURI" :value="voice.voiceURI">{{ voice.name }} · {{ voice.lang }}</option>
      </select></label>
      <label>语速<select v-model.number="player.rate" aria-label="朗读语速">
        <option v-for="n in [.75,1,1.25,1.5,2]" :key="n" :value="n">{{ n }} 倍</option>
      </select></label>
      <template v-if="player.playing">
        <p>{{ player.sentence }}</p>
        <button @click="player.toggle">{{ player.paused ? '继续朗读' : '暂停朗读' }}</button>
        <button @click="player.stop">停止朗读</button>
        <button v-if="current !== player.anchor" @click="$emit('return')">回到朗读起点</button>
      </template>
      <button class="primary" @click="player.play">{{ player.playing ? '从当前页重新朗读' : '从这里朗读本章' }}</button>
    </template>
    <p v-else>系统暂无离线语音。请在系统的语音或文字转语音设置里安装对应语言的离线语音包，再重新打开阅读器。</p>
    <p v-if="player.failure" role="alert">{{ player.failure }}</p>
  </div>
</template>
<style scoped>
.speech-controls { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; line-height: 1.55; }
.speech-controls label { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 10px; }
.speech-controls label, .speech-controls button, .speech-controls p { margin: 0; }
.speech-controls select { width: 100%; min-width: 0; text-overflow: ellipsis; }
.speech-controls [role=alert] { color: var(--danger); }
.speech-bar {
  position: absolute; z-index: 3; bottom: calc(100% + 6px); grid-row: 3; grid-column: 1;
  display: flex; align-items: center; justify-self: center; padding: 2px 4px;
  background: var(--panel); border: 1px solid var(--line); border-radius: 12px;
  max-width: min(94%, 420px); box-shadow: var(--reader-shadow);
}
.speech-bar .quiet, .speech-bar span { min-width: 0; text-overflow: ellipsis; white-space: nowrap; display: block; overflow: hidden; }
.speech-bar .quiet { padding-inline: 6px; font-size: var(--ui-meta); }
.speech-bar .icon { flex: none; }
</style>
