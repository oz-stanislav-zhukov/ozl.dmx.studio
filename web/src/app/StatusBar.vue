<template>
  <footer class="statusbar">
    <span class="statusbar__item">
      <span class="statusbar__dot" :class="dotClass" />
      {{ show.connected ? t('status.connected') : t('status.disconnected') }}
      <template v-if="show.rtt"> · {{ rttLabel }} {{ t('status.ms') }}</template>
    </span>
    <span class="statusbar__item">
      <UIIcon :name="show.status?.running ? 'play' : 'stop'" :size="10" />
      {{ !show.connected ? t('status.disconnected') : show.status?.running ? t('status.running') : t('status.stopped') }}
    </span>
    <span v-if="clockLabel" class="statusbar__item" v-tippy="{ content: clockTip, theme: 'ozl' }">
      <UIIcon name="music" :size="10" />
      {{ clockLabel }}
    </span>
    <span class="statusbar__spacer" />
    <span
      v-if="show.actionError || show.actionMessage"
      class="statusbar__item"
      :class="show.actionError ? 'statusbar__msg--error' : 'statusbar__msg--ok'"
    >
      {{ show.actionError || successMessage }}
      <button type="button" class="statusbar__action" @click="show.clearAction()">
        {{ t('status.dismiss') }}
      </button>
    </span>
    <span v-else class="statusbar__item" :class="show.dirty ? 'statusbar__msg--error' : ''">
      {{ show.dirty ? t('status.dirty') : t('status.clean') }}
    </span>
    <span
      v-if="show.connectionError"
      class="statusbar__item statusbar__msg--error"
      v-tippy="{ content: show.connectionError, theme: 'ozl' }"
    >
      <UIIcon name="warning" :size="11" />
    </span>
    <span class="statusbar__item">{{ show.bridgeInfo?.version || VERSION }}</span>
  </footer>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../shared/ui/UIIcon.vue'
import { useShowStore } from '../stores/show'
import { VERSION } from '../services/types'

const { t } = useI18n()
const show = useShowStore()
const successMessage = computed(() => show.actionMessage ? ({configure:t('console.apply'),start:t('console.start'),stop:t('console.blackout')}[show.actionMessage] || show.actionMessage) + ' ✓' : '')
// RTT is a round-trip time in milliseconds: show it as a whole number.
const rttLabel = computed(() => Math.round(show.rtt))

const dotClass = computed(() => ({
  'statusbar__dot--on': show.connected && !show.connectionError,
  'statusbar__dot--err': !!show.connectionError,
}))

const clockLabel = computed(() => {
  const clock = show.clockView
  if (!clock || clock.bpm === null) return ''
  const beat = clock.beat === null ? '' : ` · ${clock.beat}`
  return `${t('status.clock')}: ${clock.bpm.toFixed(1)}${beat}${clock.stale ? ` (${t('status.stale')})` : ''}`
})

const clockTip = computed(() => {
  const clock = show.clockView
  if (!clock) return ''
  return `${clock.source}${clock.sourceOrigin ? ` (${clock.sourceOrigin})` : ''}${clock.deck !== null ? ` · deck ${clock.deck}` : ''}`
})
</script>
