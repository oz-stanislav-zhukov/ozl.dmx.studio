<template>
  <div class="aspectrum">
    <div class="aspectrum__head">
      <h3>{{ t('audio.spectrumTitle') }}</h3>
      <span class="aspectrum__note">{{ t('audio.spectrumScale') }}</span>
    </div>
    <div v-if="!bands.length" class="aspectrum__empty">
      <i class="bi bi-bar-chart" aria-hidden="true"></i>
      <span>{{ t('audio.spectrumUnavailable') }}</span>
    </div>
    <div v-else class="aspectrum__plot">
      <div class="aspectrum__scale" aria-hidden="true">
        <span>0</span>
        <span>-36</span>
        <span>-72</span>
      </div>
      <div class="aspectrum__frame">
        <div class="aspectrum__bars">
          <div v-for="(value, i) in bands" :key="i" class="aspectrum__col">
            <span
              class="aspectrum__fill"
              :style="{ height: (clamp01(value) * 100).toFixed(1) + '%' }"
            />
          </div>
        </div>
        <div v-if="freqLabels.length" class="aspectrum__labels" aria-hidden="true">
          <span
            v-for="lab in freqLabels"
            :key="lab.index"
            :style="{ left: ((lab.index / Math.max(1, bands.length - 1)) * 100).toFixed(1) + '%' }"
          >{{ lab.text }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

// Live frequency bar display for REAL spectrum data (AudioStatus.spectrum,
// values normalized 0..1). Bands are resampled to 16 columns by averaging;
// frequency labels (60/250/1k/4k/16k) are placed from spectrumHz when the
// helper provides it. Without spectrum data an honest fallback is shown;
// nothing here is simulated.
const props = defineProps<{
  spectrum?: number[]
  spectrumHz?: number[]
}>()
const { t } = useI18n()

const BAND_COUNT = 16
const TARGET_HZ = [60, 250, 1000, 4000, 16000]

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(Number(v)) ? Number(v) : 0))
}

const bands = computed<number[]>(() => {
  const source = props.spectrum
  if (!source || !source.length) return []
  const clean = source.map(clamp01)
  if (clean.length === BAND_COUNT) return clean
  const out: number[] = []
  const bucket = clean.length / BAND_COUNT
  for (let i = 0; i < BAND_COUNT; i++) {
    const from = Math.floor(i * bucket)
    const to = Math.max(from + 1, Math.min(clean.length, Math.floor((i + 1) * bucket)))
    let sum = 0
    for (let j = from; j < to; j++) sum += clean[j]
    out.push(sum / (to - from))
  }
  return out
})

function formatHz(hz: number): string {
  if (hz >= 1000) {
    const khz = hz / 1000
    return `${Number.isInteger(khz) ? khz : khz.toFixed(1)}k`
  }
  return String(Math.round(hz))
}

const freqLabels = computed(() => {
  const hz = props.spectrumHz
  const source = props.spectrum
  if (!hz || !hz.length || !source || !source.length) return []
  const used = new Set<number>()
  const labels: { index: number; text: string }[] = []
  for (const target of TARGET_HZ) {
    let bestIndex = 0
    let bestDiff = Infinity
    hz.forEach((value, index) => {
      const diff = Math.abs(value - target)
      if (diff < bestDiff) {
        bestDiff = diff
        bestIndex = index
      }
    })
    // Map the spectrum index onto a resampled band column.
    const band = Math.round((bestIndex / Math.max(1, source.length - 1)) * (BAND_COUNT - 1))
    if (used.has(band)) continue
    used.add(band)
    labels.push({ index: band, text: formatHz(hz[bestIndex]) })
  }
  return labels
})
</script>