<template>
  <div class="settings-group music-apps">
    <div class="settings-group__row">
      <span>{{ copy.primary }}</span>
      <MusicPicker :model-value="preferred" @pick="choose" />
    </div>
    <div v-for="id in players" :key="id" class="settings-group__row">
      <strong>{{ copy[id] }}</strong>
      <div class="music-apps__actions">
        <UIButton v-if="music" variant="quiet" :disabled="busy" @blur="confirm = undefined" @click="reset(id)">
          {{ confirm === id ? copy.confirm : copy.clear }}
        </UIButton>
        <UIButton :disabled="busy" @click="selected = id"><UIIcon name="box-arrow-in-right" :size="14" />{{ copy.signIn }}</UIButton>
      </div>
    </div>
    <div v-if="music" class="settings-group__row">
      <strong>Numark · EngineX</strong>
      <UIButton @click="music.action('console').catch(() => note = copy.failed)">{{ copy.signIn }}</UIButton>
    </div>
    <p v-if="music" role="status">{{ note || copy.about }}</p>
    <MusicWindow v-if="selected" :initial="selected" @close="selected = undefined" />
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import MusicPicker from './MusicPicker.vue'
import MusicWindow from './MusicWindow.vue'
import { players, preferred, choose, music, useMusicCopy, type Player } from './music'
const copy = useMusicCopy()
const selected = ref<Player>()
const confirm = ref<Player>()
const note = ref('')
const busy = ref(false)
async function reset(id: Player) {
  if (confirm.value !== id) { confirm.value = id; return }
  busy.value = true
  confirm.value = undefined
  try { await music?.action('clear',id,''); note.value = copy.value[id] + ' · ' + copy.value.cleared }
  catch { note.value = copy.value.failed }
  finally { busy.value = false }
}
</script>
<style scoped lang="scss">
.music-apps {
  &__actions { display:flex; gap:8px; }
  p { color:var(--color-text-secondary); font-size:12px; margin-top:10px; }
  @media (max-width:560px) { .settings-group__row { display:flex; flex-wrap:wrap; } }
}
</style>
