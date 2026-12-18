<template>
  <span class="eos__cover-slot" :aria-busy="loading && !artwork">
    <img v-if="artwork" class="eos__deck-cover" :src="artwork" :alt="t('engine.nativeArtwork')" width="36" height="36" />
    <span v-else-if="loading" class="eos__deck-cover eos__cover-skeleton eos__skeleton" :aria-label="t('engine.artworkLoading')" role="img" />
    <img v-else-if="loaded && !failed.has(generatedKey)" :key="generatedKey"
      class="eos__deck-cover eos__cover-generated" :data-generated-cover="generatedKey"
      :src="generatedUrl" :alt="description" :title="description"
      width="36" height="36" decoding="async" @error="hideFailedGeneratedCover" />
    <span v-else class="eos__cover-empty" aria-hidden="true"><UIIcon name="vinyl" :size="15" /></span>
  </span>
</template>

<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { coverPalette } from '../../services/engineCover'
import UIIcon from '../../shared/ui/UIIcon.vue'

const props = defineProps<{ artwork?: string; loaded: boolean; loading: boolean; musicalKey?: string | null; title?: string | null }>()
const { t } = useI18n()
// The matching Go route accepts only these fixed keys. No title, generation
// or status-poll value can invalidate a cover with the same normalized key.
const camelot = computed(() => coverPalette(props.musicalKey).camelot)
const generatedKey = computed(() => camelot.value ?? 'neutral')
const generatedUrl = computed(() => '/api/engine-media/cover-v1/' + generatedKey.value + '.jpg')
const description = computed(() => camelot.value
  ? t('engine.generatedArtwork', { key: camelot.value })
  : t('engine.generatedArtworkNeutral'))
const failed = shallowRef(new Set<string>())

function hideFailedGeneratedCover(event: Event) {
  const key = (event.currentTarget as HTMLImageElement).dataset.generatedCover
  if (key && key === generatedKey.value && !failed.value.has(key)) {
    failed.value = new Set([...failed.value, key])
  }
}
</script>
