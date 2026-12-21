<template>
  <div class="settings-group__row">
    <div class="settings-group__text">
      <strong>{{ copy.title }}</strong>
      <span>{{ copy.hint }}</span>
    </div>
    <UISelect v-model="soundQuality" :options="options" :aria-label="copy.title" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UISelect from '../../shared/ui/UISelect.vue'
import { soundQualities, soundQuality } from '../../services/stageSound'

// How good the party's sound on the NY27 stage is: Opus bitrates up to
// plain 16-bit (about 1.5 Mbit/s for every listener).
const { locale } = useI18n()
const text = {
  ru: { title: 'Звук на сайт', hint: 'Качество музыки на 3D сцене. 510 кбит/с на слух не отличить от оригинала.', kbps: 'Opus {n} кбит/с' },
  en: { title: 'Sound to the site', hint: 'Music quality on the 3D stage. 510 kbit/s sounds the same as the original.', kbps: 'Opus {n} kbit/s' },
}
const copy = computed(() => text[locale.value === 'en' ? 'en' : 'ru'])
const options = computed(() => soundQualities.map(value => ({ value, label: copy.value.kbps.replace('{n}', value) })))
</script>
