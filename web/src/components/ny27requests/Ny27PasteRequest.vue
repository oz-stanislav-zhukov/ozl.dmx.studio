<template>
  <details class="ny27-requests__handoff" data-paste-request>
    <summary>{{ copy.title }}</summary>
    <div class="ny27-requests__paste">
      <label class="ui-input-field ny27-requests__field">
        <span>{{ copy.label }}</span>
        <textarea v-model="plain" class="ui-input" maxlength="244" :placeholder="copy.placeholder"
          rows="2" autocomplete="off" data-paste-track />
      </label>
      <UIButton :disabled="!parsed" data-fill-track @click="fill">{{ copy.fill }}</UIButton>
    </div>
  </details>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'
import { parseNy27TrackClipboard } from './ny27TrackPrefill'
import { applyNy27TrackPrefill } from './ny27RequestsDraft'

const { locale } = useI18n()
const copy = computed(() => locale.value === 'ru' ? {
  title: 'Вставить из админки',
  label: 'Скопированные название и артист',
  placeholder: 'Название трека\nАртист',
  fill: 'Подставить',
} : {
  title: 'Paste an admin request',
  label: 'Copied track title and artist',
  placeholder: 'Track title\nArtist',
  fill: 'Fill search fields',
})
const plain = ref('')
const parsed = computed(() => parseNy27TrackClipboard(plain.value))

function fill() {
  if (!parsed.value || !applyNy27TrackPrefill(parsed.value)) return
  plain.value = ''
}
</script>
