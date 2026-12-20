<template>
  <div class="settings-group music-apps">
    <div class="settings-group__row">
      <span>{{ copy.primary }}</span>
      <MusicPicker :model-value="preferred" @pick="choose" />
    </div>
    <div v-for="id in players" :key="id" class="settings-group__row">
      <strong>{{ copy[id] }} <small role="status"> · {{ status[id] || copy.notConnected }}</small></strong>
      <div class="music-apps__actions">
        <UIButton v-if="music && status[id] === copy.connected" variant="quiet" :disabled="busy" @blur="confirm = undefined" @click="reset(id)">
          {{ confirm === id ? copy.confirm : copy.clear }}
        </UIButton>
        <UIButton v-else :disabled="busy" @click="selected = id"><UIIcon name="box-arrow-in-right" :size="14" />{{ copy.signIn }}</UIButton>
      </div>
    </div>
    <NumarkAccess v-if="music" />
    <p v-if="music" role="status">{{ note || copy.about }}</p>
    <MusicWindow v-if="selected" :initial="selected" @close="afterLogin" />
  </div>
</template>
<script setup lang="ts">
import { ref, onMounted } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import MusicPicker from './MusicPicker.vue'
import NumarkAccess from './NumarkAccess.vue'
import MusicWindow from './MusicWindow.vue'
import { players, preferred, choose, music, useMusicCopy, type Player } from './music'
const copy = useMusicCopy()
const selected = ref<Player>()
const confirm = ref<Player>()
const note = ref('')
const busy = ref(false)
const status = ref<Partial<Record<Player,string>>>({})
async function check(id:Player) {
  status.value[id]=copy.value.checking
  const ok=await music?.action('auth',id).catch(()=>null)
  status.value[id]=ok?.ready?copy.value.connected:''
}
onMounted(() => {
  players.forEach(check)
})
function afterLogin(){
  if(selected.value) void check(selected.value)
  selected.value=undefined
}
async function reset(id: Player) {
  if (confirm.value !== id) { confirm.value = id; return }
  busy.value = true
  confirm.value = undefined
  try { await music?.action('clear',id,''); status.value[id]=''; note.value = copy.value[id] + ' · ' + copy.value.cleared }
  catch { note.value = copy.value.failed }
  finally { busy.value = false }
}
</script>
<style lang="scss">
.music-apps {
  &__actions { display:flex; flex-wrap:wrap; gap:8px; }
  &__key {
    display:grid;
    gap:8px;
    padding:8px 0;
    .ui-input-field { flex:1 1 160px; }
    small { color:var(--color-text-secondary); }
  }
  p { color:var(--color-text-secondary); font-size:12px; margin-top:10px; }
  @media (max-width:560px) { .settings-group__row { display:flex; flex-wrap:wrap; } }
}
</style>
