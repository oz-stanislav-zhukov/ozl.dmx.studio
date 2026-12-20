<template>
  <UIModal id="music-player" :open="true" size="lg" :title="title || (login ? copy[player] : copy.hint)"
    :close-label="copy.close" @update:open="close">
    <div class="music-window">
      <form @submit.prevent="run()">
        <MusicPicker v-if="!login" :model-value="player" @pick="switchPlayer" />
        <UIInput v-if="!login" v-model="text" :maxlength="256" :aria-label="copy.placeholder"
          :placeholder="copy.placeholder" autocomplete="off" />
        <UIButton v-if="!login" type="submit" variant="primary" :disabled="!text.trim()">{{ copy.search }}</UIButton>
        <span v-else class="domain">{{ player === 'apple' ? copy.appleHow : player === 'vk' ? 'vk.ru' : 'login.tidal.com' }}</span>
        <UIButton variant="quiet" :aria-label="copy.browser" v-tippy="copy.browser" @click="external">
          <UIIcon name="box-arrow-up-right" :size="14" />
        </UIButton>
      </form>
      <div ref="host" class="music-window__host">
        <div v-if="failed" role="alert">
          <p>{{ copy.failed }}{{ errorCode }}</p>
          <UIButton v-if="music" @click="run()">{{ copy.retry }}</UIButton>
          <UIButton variant="primary" @click="external">{{ copy.browser }}</UIButton>
        </div>
        <span v-else-if="loading" role="status">{{ copy.loading }}</span>
      </div>
    </div>
  </UIModal>
</template>
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIModal from '../../shared/ui/UIModal.vue'
import MusicPicker from './MusicPicker.vue'
import { music, useMusicCopy, type Player } from './music'
const props = defineProps<{ initial: Player; query?: string; track?: string; title?: string }>()
const emit = defineEmits<{ close: [] }>()
const copy = useMusicCopy()
const login = props.query === undefined
const player = ref(props.initial)
const text = ref(props.query ?? props.track ?? '')
const host = ref<HTMLElement>()
const failed = ref(!music)
const errorCode = ref('')
const loading = ref(true)
let disposed = false
let timer = 0
let unsubscribe: (() => void) | undefined
function bounds() {
  const r = host.value?.getBoundingClientRect()
  if (r) return { x:r.x, y:r.y, width:r.width, height:r.height }
}
function resize() {
  if (!failed.value && !disposed && host.value) void music?.action('resize', undefined, undefined, bounds())
}
const observer = new ResizeObserver(resize)
function close() { emit('close') }
function fail() {
  failed.value = true
  loading.value = false
  void music?.action('close')
}
function run() {
  if (disposed || !music || !host.value || (!login && !text.value.trim())) return
  errorCode.value = ''
  failed.value = false
  loading.value = true
  clearTimeout(timer)
  timer = window.setTimeout(fail, 25000)
  void music.action('open',player.value,text.value.trim(),bounds()).catch(fail)
}
function switchPlayer(id: Player) { player.value = id; run() }
function external() {
  if (music) void music.action('browser',player.value,text.value.trim()).catch(fail)
  else {
    const q = encodeURIComponent(text.value.trim())
    const url = player.value === 'apple' ? 'https://music.apple.com/' + (q && 'search?term=' + q) : player.value === 'vk' ? (q ? 'https://vk.ru/audio?section=search&q='+q : 'https://vk.ru/music')
      : (q ? 'https://tidal.com/search?q='+q : 'https://login.tidal.com/')
    window.open(url,'_blank','noopener,noreferrer')
  }
}
onMounted(async () => {
  unsubscribe = music?.onState(state => {
    clearTimeout(timer)
    if (state === 'close') close()
    else if (state.startsWith('failed')) {
      if (/^failed-\d{3}$/.test(state)) errorCode.value = ' · HTTP ' + state.slice(7)
      fail()
    }
    else loading.value = false
  })
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  await Promise.all(host.value?.closest('.ui-modal')?.getAnimations().map(a => a.finished.catch(() => {})) ?? [])
  if (disposed || !host.value) return
  observer.observe(host.value)
  window.addEventListener('resize', resize)
  run()
})
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(timer)
  observer.disconnect()
  window.removeEventListener('resize',resize)
  unsubscribe?.()
  void music?.action('close')
})
</script>
<style lang="scss">
.ui-modal:has(.music-window) {
  width: min(1120px, 96vw); max-width: none; height: min(810px, 92vh);
  .ui-modal__body { display:flex; min-height:0; flex:1; padding:0; }
}
.music-window {
  display:flex; flex:1; min-width:0; flex-direction:column;
  form { display:flex; align-items:center; gap:8px; padding:8px 12px; }
  .ui-input-field, .domain { flex:1; min-width:0; }
  .domain { color:var(--color-text-secondary); }
  &__host { display:grid; place-items:center; text-align:center; flex:1; background:var(--color-editor-bg); }
  p { margin:0 0 14px; }
  @media (max-width:590px) { form { flex-wrap:wrap; } .music-pick { margin-right:40%; } }
}
</style>
