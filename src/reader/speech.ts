import { onMounted, onBeforeUnmount, reactive, ref, shallowRef, type Ref } from 'vue'
import type { Contents, Location, Rendition } from 'epubjs'

export function useSpeech(location: Ref<Location | undefined>, getRendition: () => Rendition | undefined,
  language: () => string, status: Ref<string>, close: () => void) {
  const synth = window.speechSynthesis
  const voices = shallowRef<SpeechSynthesisVoice[]>([])
  const choice = ref('')
  const rate = ref(1)
  const playing = ref(false)
  const paused = ref(false)
  const sentence = ref('')
  const anchor = ref('')
  const failure = ref('')
  let utterance: SpeechSynthesisUtterance | undefined
  function refresh() {
    voices.value = synth?.getVoices().filter(v => v.localService) || []
    if (!voices.value.some(v => v.voiceURI === choice.value)) choice.value = ''
  }
  function stop() {
    const active = playing.value
    playing.value = paused.value = false
    utterance = undefined
    if (active) synth.cancel()
  }
  function toggle() {
    if (!playing.value) return
    if (paused.value) synth.resume()
    else synth.pause()
    paused.value = !paused.value
  }
  function play() {
    const start = location.value?.start
    const voice = voices.value.find(v => v.voiceURI === choice.value)
      ?? voices.value.find(v => v.lang.startsWith(language().split('-')[0])) ?? voices.value[0]
    if (!start || !voice) return
    stop()
    failure.value = ''
    try {
      const content = (getRendition()?.getContents() as unknown as Contents[])?.find(c => c.sectionIndex === start.index)
      if (!content) throw new Error()
      const range = content.document.createRange()
      range.selectNodeContents(content.content)
      const here = content.range(start.cfi)
      if (here) range.setStart(here.startContainer, here.startOffset)
      const chunks = range.toString().match(/[^。！？.!?\n]{1,140}[。！？.!?]?/gu)?.filter(t => t.trim()) || []
      if (!chunks.length) throw new Error()
      anchor.value = start.cfi
      let index = 0
      function next() {
        if (!playing.value) return
        if (index === chunks.length) {
          stop()
          status.value = '本章朗读结束'
          return
        }
        sentence.value = chunks[index++]
        const line = new SpeechSynthesisUtterance(sentence.value)
        utterance = line
        line.voice = voice
        line.rate = rate.value
        line.onend = () => { if (utterance === line) next() }
        line.onerror = () => {
          if (utterance !== line) return
          stop()
          failure.value = status.value = '朗读已中断，请检查系统离线语音包。'
        }
        synth.speak(line)
      }
      playing.value = true
      synth.resume()
      next()
      close()
    } catch {
      stop()
      failure.value = '当前位置没有可朗读的文字，或系统语音不可用。'
    }
  }
  onMounted(() => {
    refresh()
    synth?.addEventListener('voiceschanged', refresh)
  })
  onBeforeUnmount(() => {
    stop()
    synth?.removeEventListener('voiceschanged', refresh)
  })
  return reactive({ voices, choice, rate, playing, paused, sentence, anchor, failure, toggle, play, stop })
}
export type SpeechPlayer = ReturnType<typeof useSpeech>
