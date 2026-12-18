<template>
  <details class="ny27-requests__handoff" data-engine-prepare>
    <summary>{{ copy.heading }}</summary>
    <template v-if="!provider">
      <p class="ny27-requests__muted">{{ copy.manual }}</p>
      <p>{{ copy.guide }}</p>
      <p class="ny27-requests__muted">{{ copy.verify }}</p>
    </template>
    <template v-else>
      <div class="ny27-requests__playlist-bar">
        <p v-if="valid" role="status" class="ny27-requests__muted">{{ copy.target }} {{ valid.driveLabel }}</p>
        <p v-else role="status" class="ny27-requests__muted">{{ target?.status === 'blocked' ? copy.blocked[target.reason] : copy.noTarget }}</p>
        <UIButton :busy="checking" :disabled="!!active" @click="check">{{ copy.check }}</UIButton>
      </div>
      <p v-if="!queue.length" class="ny27-requests__muted">{{ copy.empty }}</p>
      <p v-if="noWrite" role="alert" class="ny27-requests__error">{{ copy.noWrite }}</p>
      <ul v-if="queue.length" class="ny27-requests__rows">
        <li v-for="track in queue" :key="track.id" class="ny27-requests__row">
          <div class="ny27-requests__track">
            <strong class="is-selectable">{{ track.title }}</strong>
            <small v-if="delivery.get(track)" role="status" class="ny27-requests__muted">
              {{ copy.phases[delivery.get(track)!.phase] }}
            </small>
          </div>
          <UIButton v-if="!delivery.has(track)" variant="quiet" data-engine-send
            :busy="active === track && sending" :disabled="!valid || checking || !!active"
            :aria-label="copy.send + ': ' + track.title" @click="send(track)">{{ copy.send }}</UIButton>
          <UIButton v-else-if="!['confirmed', 'failed'].includes(delivery.get(track)!.phase)" variant="quiet"
            :busy="active === track && !sending" :disabled="!!active || checking"
            :aria-label="copy.refresh + ': ' + track.title" @click="refresh(track)">{{ copy.refresh }}</UIButton>
        </li>
      </ul>
    </template>
  </details>
</template>

<script setup lang="ts">
import { computed, inject, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'
import { engineHandoffCopy } from './engineHandoffCopy'
import type { LocalTrack } from './ny27LocalLibrary'
import { ENGINE_TARGET_MAX_AGE, engineDropForProvider, ny27EngineDropKey, usableEngineTarget, type EngineDelivery, type EngineDropProvider, type EngineTarget } from './ny27EngineDrop'

const props = defineProps<{ queue: readonly LocalTrack[] }>()
const { locale } = useI18n()
const copy = computed(() => engineHandoffCopy(locale.value))
const provider = inject<EngineDropProvider | null>(ny27EngineDropKey, null)
const flow = engineDropForProvider(provider)
const target = shallowRef<EngineTarget | null>(null)
const valid = computed(() => target.value && usableEngineTarget(target.value) ? target.value : null)
const delivery = shallowRef(new Map<LocalTrack, EngineDelivery>())
const checking = ref(false)
const sending = ref(false)
const active = shallowRef<LocalTrack | null>(null)
const noWrite = ref(false)
let validityTimer: number | undefined
let mounted = true
onUnmounted(() => { mounted = false; window.clearTimeout(validityTimer) })
watch(() => props.queue, (tracks) => {
  if (!provider) return
  const restored = new Map<LocalTrack, EngineDelivery>()
  for (const track of tracks) {
    const previous = flow.get(track)
    if (previous) restored.set(track, previous)
  }
  delivery.value = restored
}, { immediate: true })

async function check() {
  if (checking.value || active.value) return
  noWrite.value = false
  checking.value = true
  try {
    const result = await flow.inspect()
    if (!mounted) return
    target.value = result
    window.clearTimeout(validityTimer)
    if (usableEngineTarget(result)) {
      validityTimer = window.setTimeout(() => {
        if (target.value === result) target.value = null
      }, Math.max(0, ENGINE_TARGET_MAX_AGE - (Date.now() - result.checkedAt)))
    }
  } finally { checking.value = false }
}

function record(track: LocalTrack, result: EngineDelivery | null) {
  if (!result) { noWrite.value = true; return }
  delivery.value = new Map(delivery.value).set(track, result)
}

async function send(track: LocalTrack) {
  if (checking.value || active.value || !valid.value || delivery.value.has(track)) return
  const current = valid.value
  active.value = track
  sending.value = true
  noWrite.value = false
  try {
    if (!usableEngineTarget(current)) { target.value = null; noWrite.value = true; return }
    record(track, await flow.send(track, current))
  } finally { active.value = null; sending.value = false }
}

async function refresh(track: LocalTrack) {
  if (checking.value || active.value || !delivery.value.has(track)) return
  active.value = track
  noWrite.value = false
  try { record(track, await flow.refresh(track)) } finally { active.value = null }
}
</script>
