<template>
  <section v-if="engine" class="bind-bar" :aria-label="copy.title">
    <h2>{{ copy.title }}</h2>
    <div class="bind-bar__pads">
      <div
        v-for="bind in engine.binds" :key="bind.id" class="bind-pad"
        :data-on="engine.active.has(bind.id) || undefined" :data-error="engine.errors.has(bind.id) || undefined"
      >
        <button
          v-tippy="{ content: hint(bind), theme: 'ozl' }" type="button" class="bind-pad__hit" :disabled="!ready"
          :aria-pressed="bind.mode === 'toggle' ? engine.active.has(bind.id) : undefined" :aria-label="copy.press + ': ' + bind.name"
          @pointerdown="event => down(event, bind.id)" @pointerup="engine.release(bind.id)" @pointercancel="engine.release(bind.id)"
          @click="event => { if (event.detail === 0) tap(bind.id) }"
        >
          <span class="bind-pad__name">{{ bind.name }}</span>
          <kbd v-if="keyOf(bind)">{{ keyOf(bind) }}</kbd>
        </button>
        <button type="button" class="bind-tool" :aria-label="copy.edit + ': ' + bind.name" @click="editing = bind.id"><UIIcon name="sliders" :size="13" /></button>
      </div>
      <button
        v-tippy="{ content: copy.add, theme: 'ozl' }" type="button" class="bind-bar__add" :aria-label="copy.add"
        :disabled="engine.binds.length >= MAX_BINDS" @click="add"
      ><UIIcon name="plus" :size="14" /></button>
    </div>
    <BindEditor :bind="edited" :engine="engine" :banks="banks" :read="read" @close="editing = ''" @open="id => { editing = id }" />
  </section>
</template>

<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import BindEditor from './BindEditor.vue'
import { useBindStrings } from '../../i18n/binds'
import { MAX_BINDS, type Bind } from '../../services/binds/model'
import { bindsKey } from '../../services/binds/useBinds'
import { noteName } from '../../services/midiKeys'
import type { MonitorFrame } from '../monitor/monitorData'
import type { ManualBankView } from '../fixtures/manualStrips'
import { codeName, type FrameReader } from './bindSteps'
import './binds.scss'

const props = defineProps<{ banks: ManualBankView[]; frames: ReadonlyMap<number, MonitorFrame>; ready: boolean }>()
const copy = useBindStrings()
const engine = inject(bindsKey, null)
const editing = ref('')
const edited = computed(() => engine?.binds.find(b => b.id === editing.value) ?? null)
const read: FrameReader = bank => bank.strips.map(s => props.frames.get(bank.fixture.universe)?.values[s.address - 1] ?? 0)

const keyOf = (bind: Bind) => !bind.trigger ? '' : bind.trigger.kind === 'midi' ? noteName(bind.trigger.note) : codeName(bind.trigger.code)
function hint(bind: Bind) {
  const error = engine?.errors.get(bind.id)
  return error ? copy.value.errors[error] : copy.value.modes[bind.mode]
}
function down(event: PointerEvent, id: string) {
  if (event.button !== 0) return
  if (event.isTrusted) (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId) // a held pad hears its own release
  engine?.press(id)
}
// Enter or Space on a focused pad has no separate release.
function tap(id: string) {
  engine?.press(id)
  setTimeout(() => engine?.release(id), 200)
}
function add() {
  const made = engine?.add(copy.value.name.replace('{n}', String(engine.binds.length + 1)))
  if (made) editing.value = made.id
}
</script>
