<template>
  <div class="inspector">
    <div class="inspector__title">
      <UIIcon name="lamp" :size="13" />
      {{ t('ctx.edit') }} #{{ index + 1 }}
    </div>
    <div class="inspector__row">
      <label>{{ t('fixtures.profile') }}</label>
      <UISelect v-model="fixture.profile" :options="profileOptions" @update:model-value="onProfileChange" />
    </div>
    <div class="inspector__row">
      <label>{{ t('fixtures.universe') }}</label>
      <UIInputNumber v-model="fixture.universe" :min="1" :max="32768" :step="1" />
    </div>
    <div class="inspector__row">
      <label>{{ t('fixtures.address') }}</label>
      <UIInputNumber v-model="fixture.address" :min="1" :max="512" :step="1" />
    </div>
    <div class="inspector__row">
      <label>{{ t('fixtures.position') }}</label>
      <div style="display: flex; gap: 6px;">
        <UIInputNumber :model-value="fixture.x ?? 0.5" @update:model-value="fixture.x=$event" :min="0" :max="1" :step="0.05" />
        <UIInputNumber :model-value="fixture.y ?? 0.5" @update:model-value="fixture.y=$event" :min="0" :max="1" :step="0.05" />
      </div>
    </div>

    <!-- Motor parking switch: canonical BEKBOES DW-8BLL 18CH only. -->
    <div v-if="isBek" class="inspector__row">
      <label>{{ t('fixtures.motorMovement') }}</label>
      <div class="inspector__motor">
        <UISwitch
          :model-value="motionEnabled"
          :disabled="!motorParkingSupported"
          :aria-label="t('fixtures.motorMovement')"
          @update:model-value="onMotionChange"
        />
        <span>{{ motionEnabled ? t('common.yes') : t('common.no') }}</span>
      </div>
    </div>
    <p v-if="isBek" class="inspector__hint">
      {{ motorParkingSupported ? t('fixtures.motorHint') : t('fixtures.motorUnsupported') }}
    </p>

    <p class="inspector__hint">{{ t('fixtures.subtitle') }}</p>
    <UIButton variant="danger" @click="remove">
      <UIIcon name="trash" :size="12" />{{ t('fixtures.remove') }}
    </UIButton>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../shared/ui/UIIcon.vue'
import UISelect from '../shared/ui/UISelect.vue'
import UIInputNumber from '../shared/ui/UIInputNumber.vue'
import UISwitch from '../shared/ui/UISwitch.vue'
import UIButton from '../shared/ui/UIButton.vue'
import { useShowStore } from '../stores/show'
import { ensureProfileDefInDraft } from '../components/fixtures/profileDraft'
import { isCanonicalBekboes } from './bekboes'

const props = defineProps<{ index: number }>()
const { t } = useI18n()
const show = useShowStore()

const fixture = computed(() => show.draft.patch[props.index]!)

const profileOptions = computed(() => show.profiles.map(p => ({ value: p.name, label: `${p.name} (${p.width} CH)` })))

// Motor movement control only for the canonical BEKBOES DW-8BLL 18CH and
// only when the helper reports motor parking support (capabilities flag).
const isBek = computed(() => isCanonicalBekboes(fixture.value.profile))
const motorParkingSupported = computed(() => show.status?.capabilities?.motorParking === 1)
const motionEnabled = computed(() => fixture.value.motionEnabled === true)

function onMotionChange(value: boolean) {
  fixture.value.motionEnabled = value
}

function onProfileChange(name: string) {
  try {
    ensureProfileDefInDraft(show, name)
  } catch {
    // Store records the error; the selection itself stays valid.
  }
}

function remove() {
  show.removeFixture(props.index)
}
</script>