<template>
  <div class="ov-decks">
    <section
      v-for="deck in view.decks" :key="deck.id" class="ov-deck" :style="look(deck.id)" :data-live="deck.live"
      :aria-label="t('overview.deck', { n: deck.id })" :aria-busy="show.loading"
    >
      <div class="ov-deck__top">
        <EngineCover
          :artwork="assetOf(view.media[deck.id])?.artwork" :loaded="!!view.media[deck.id]" :loading="waiting(deck.id)"
          :musical-key="view.media[deck.id]?.key" :title="view.media[deck.id]?.title"
        />
        <div class="ov-deck__track">
          <div class="ov-deck__line">
            <span>{{ t('overview.deck', { n: deck.id }) }}</span>
            <EngineSource :service="view.media[deck.id]?.service" />
            <span v-if="deck.live" class="ov-pill" :data-on="deck.playing === true && !deck.cue">{{ t(state(deck)) }}</span>
            <span v-if="deck.master || deck.lead" class="ov-pill">{{ t(deck.master ? 'overview.master' : 'overview.lead') }}</span>
          </div>
          <h2 :title="view.media[deck.id]?.title ?? undefined">{{ view.media[deck.id]?.title ?? t(deck.live ? 'engine.noTitle' : 'overview.unknown') }}</h2>
          <p>{{ view.media[deck.id]?.artist || (deck.live ? '' : t(show.status?.deckError ? 'overview.deckError' : 'overview.noTelemetry')) }}</p>
        </div>
        <div class="ov-deck__tempo"><strong>{{ deck.bpm === null ? '--' : deck.bpm.toFixed(1) }}</strong><small>BPM</small></div>
      </div>

      <div class="ov-deck__wave">
        <EngineDeckOverview :points="view.media[deck.id]?.marks" :wave="assetOf(view.media[deck.id])?.wave" :position-ms="deck.live ? deck.positionMs : null" />
      </div>

      <dl class="ov-deck__facts">
        <div><dt class="sr-only">{{ t('overview.position') }}</dt><dd>{{ time(deck.positionMs) }}<small v-if="view.media[deck.id]?.durationMs"> / {{ time(view.media[deck.id]!.durationMs) }}</small></dd></div>
        <div v-if="view.media[deck.id]?.key"><dt class="sr-only">{{ t('engine.trackKey') }}</dt><dd class="ov-deck__key">{{ view.media[deck.id]!.key }}</dd></div>
        <div><dt>{{ t('overview.pitch') }}</dt><dd>{{ deck.pitch === null ? t('common.na') : (deck.pitch >= 0 ? '+' : '') + deck.pitch.toFixed(2) + '%' }}</dd></div>
        <div class="ov-deck__beat">
          <dt class="sr-only">{{ t('overview.beat') }}</dt>
          <dd><span class="sr-only">{{ deck.phase === null ? t('common.na') : Math.floor(deck.phase) + 1 }}</span>
            <i v-for="n in 4" :key="n" :data-on="deck.phase !== null && Math.floor(deck.phase) + 1 === n" aria-hidden="true" /></dd>
        </div>
      </dl>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import EngineCover from '../engine/EngineCover.vue'
import EngineDeckOverview from '../engine/EngineDeckOverview.vue'
import EngineSource from '../engine/EngineSource.vue'
import { EnginePresentationCache } from '../../services/enginePresentation'
import { useEngineAssets } from '../../services/engineAssets'
import { engineKeyInk } from '../../services/engineKeyInk'
import type { EngineDeck } from '../../services/engineTelemetry'
import type { useShowStore } from '../../stores/show'

// The same readings as the Engine OS tab, for looking only.
const props = defineProps<{ show: ReturnType<typeof useShowStore> }>()
const { t } = useI18n()
const cache = new EnginePresentationCache()
const view = computed(() => cache.read(props.show.status, props.show.connected, props.show.statusElapsedMs, props.show.rtt, performance.now()))
const assetOf = useEngineAssets(computed(() => view.value.media), { detail: false })

const waiting = (id: number) => props.show.loading && !props.show.status || !!view.value.media[id]?.artwork && (assetOf(view.value.media[id])?.artworkPending ?? true)
const state = (deck: EngineDeck) => deck.playing === null ? 'overview.unknown' : deck.cue ? 'overview.cue' : deck.playing ? 'overview.playing' : 'overview.paused'
function look(id: number) {
  const media = view.value.media[id], art = assetOf(media)?.artwork
  return { '--deck-tint': media?.deckColor ?? undefined, '--deck-key': engineKeyInk(media?.key), '--deck-art': art ? `url("${art}")` : undefined }
}
function time(ms: number | null) {
  if (ms === null || !Number.isFinite(ms)) return '--:--'
  const total = Math.floor(Math.max(0, ms) / 1000)
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0')
}
</script>
