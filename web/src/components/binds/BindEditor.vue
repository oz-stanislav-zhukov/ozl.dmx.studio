<template>
  <UIModal id="bind-editor" :open="!!bind" :title="bind?.name || copy.title" size="lg" body-scroll @update:open="open => { if (!open) emit('close') }">
    <div v-if="bind" class="bind-editor">
      <div class="bind-editor__top">
        <UIInput v-model="name" maxlength="40" :aria-label="copy.nameLabel" autocomplete="off" />
        <span class="bind-editor__key">
          <button
            v-tippy="{ content: copy.keyHint, theme: 'ozl' }" type="button" class="bind-chip" :data-wait="waiting || undefined"
            :aria-label="copy.key" @click="engine.learn(bind.id)"
          ><UIIcon :name="bind.trigger?.kind === 'key' ? 'keyboard' : 'music-note-list'" :size="13" />{{ waiting ? copy.wait : trigger || copy.noKey }}</button>
          <button v-if="bind.trigger && !waiting" type="button" class="bind-tool" :aria-label="copy.dropKey" @click="dropKey"><UIIcon name="close" :size="11" /></button>
        </span>
        <div class="bind-modes" role="group">
          <button v-for="mode in modes" :key="mode" type="button" :aria-pressed="bind.mode === mode" @click="set({ mode })">{{ copy.modes[mode] }}</button>
        </div>
        <UISwitch v-if="bind.mode !== 'once'" v-model="loop">{{ copy.loop }}</UISwitch>
      </div>
      <p v-if="error" class="bind-editor__error" role="status"><UIIcon name="warning" :size="13" />{{ copy.errors[error] }}</p>
      <div class="bind-editor__lists">
        <BindList :title="copy.lists[bind.mode][0] ?? ''" :steps="bind.on" v-bind="shared" @update="on => set({ on })" />
        <BindList v-if="bind.mode !== 'once'" :title="copy.lists[bind.mode][1] ?? ''" :steps="bind.off" v-bind="shared" @update="off => set({ off })">
          <button
            v-if="!bind.off.length && bind.on.length" v-tippy="{ content: copy.mirrorHint, theme: 'ozl' }" type="button" class="bind-chip"
            @click="mirror"
          ><UIIcon name="arrow-left-right" :size="12" />{{ copy.mirror }}</button>
        </BindList>
      </div>
    </div>
    <template v-if="bind" #footer>
      <UIButton variant="danger" @click="remove"><UIIcon name="trash" :size="13" />{{ copy.remove }}</UIButton>
      <UIButton class="bind-editor__copy" @click="duplicate">{{ copy.duplicate }}</UIButton>
      <UIButton variant="primary" @click="emit('close')">{{ copy.done }}</UIButton>
    </template>
  </UIModal>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import UIModal from '../../shared/ui/UIModal.vue'
import UISwitch from '../../shared/ui/UISwitch.vue'
import BindList from './BindList.vue'
import { useBindStrings } from '../../i18n/binds'
import { mirrorSteps, type Bind } from '../../services/binds/model'
import type { Binds } from '../../services/binds/useBinds'
import { noteName } from '../../services/midiKeys'
import type { ManualBankView } from '../fixtures/manualStrips'
import { codeName, type FrameReader } from './bindSteps'

// Every change is stored at once; there is nothing to apply.
const props = defineProps<{ bind: Bind | null; engine: Binds; banks: ManualBankView[]; read: FrameReader }>()
const emit = defineEmits<{ close: []; open: [id: string] }>()
const copy = useBindStrings()
const modes = ['toggle', 'hold', 'once'] as const
const set = (patch: Partial<Bind>) => { if (props.bind) props.engine.update(props.bind.id, patch) }
const name = computed({ get: () => props.bind?.name ?? '', set: (next: string | number) => set({ name: String(next).slice(0, 40) }) })
const loop = computed({ get: () => props.bind?.loop ?? false, set: next => set({ loop: next }) })
const waiting = computed(() => !!props.bind && props.engine.learning.value === props.bind.id)
const error = computed(() => props.bind ? props.engine.errors.get(props.bind.id) : undefined)
const trigger = computed(() => {
  const t = props.bind?.trigger
  return !t ? '' : t.kind === 'midi' ? noteName(t.note) : codeName(t.code)
})
const shared = computed(() => ({ banks: props.banks, binds: props.engine.binds, own: props.bind?.id ?? '', read: props.read }))
watch(() => props.bind?.id, () => { props.engine.learning.value = '' })

const dropKey = () => set({ trigger: null })
function mirror() {
  if (props.bind) set({ off: mirrorSteps(props.bind.on) })
}
function remove() {
  const id = props.bind?.id
  emit('close')
  if (id) props.engine.remove(id)
}
function duplicate() {
  if (!props.bind) return
  const made = props.engine.duplicate(props.bind.id, copy.value.copyName.replace('{name}', props.bind.name))
  if (made) emit('open', made.id)
}
</script>
