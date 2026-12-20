<template>
  <div class="overview studio-overview">
    <header class="ov-head">
      <h1>{{ t('overview.title') }}</h1>
      <ul class="ov-head__states">
        <li v-for="item in states" :key="item.key" :data-on="item.ok">
          {{ t(item.label) }}<span class="sr-only">: {{ t(item.ok ? 'common.yes' : 'common.no') }}</span>
        </li>
      </ul>
    </header>

    <p v-if="show.connectionError" class="ov-note ov-note--warn"><UIIcon name="warning" :size="14" />{{ show.connectionError }}</p>
    <OverviewDecks :show="show" />
    <OverviewSound :show="show" />
    <p v-if="bekParked" class="ov-note"><UIIcon name="info-circle" :size="14" />{{ t('overview.bekParked') }}</p>
    <OverviewFixtures :show="show" />
    <SystemMonitor :show="show" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useShowStore } from '../../stores/show'
import { awakeStore } from '../../services/awakeStore'
import { isCanonicalBekboes } from '../../app/bekboes'
import OverviewDecks from './OverviewDecks.vue'
import OverviewSound from './OverviewSound.vue'
import OverviewFixtures from './OverviewFixtures.vue'
import SystemMonitor from './SystemMonitor.vue'
import './studio-overview.scss'

const show = awakeStore(useShowStore())
const { t } = useI18n()

const states = computed(() => {
  const audio = show.audioView, clock = show.clockView
  return [
    { key: 'helper', label: 'overview.readyHelper', ok: show.connected },
    { key: 'audio', label: 'overview.readyAudio', ok: !!audio && audio.available && audio.state !== 'stale' },
    { key: 'clock', label: 'overview.readyClock', ok: !!clock && !clock.stale && clock.bpm != null },
    { key: 'dmx', label: 'overview.readyDmx', ok: show.connected && show.status?.running === true },
  ]
})
// Concise parked notice: canonical BEKBOES fixture with motor movement off.
const bekParked = computed(() => show.draft.patch.some(f => isCanonicalBekboes(f.profile) && f.motionEnabled !== true))
</script>
