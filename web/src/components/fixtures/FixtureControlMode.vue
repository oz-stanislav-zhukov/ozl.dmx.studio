<template>
  <div v-if="fixture" class="fixture-control-mode">
    <div
      class="fixture-control-mode__choices" role="group" :aria-busy="!!pending"
      :aria-label="copy.mode + ' · ' + manualAddress(target)"
    >
      <button
        type="button" class="fixture-control-mode__choice" data-op="release"
        :aria-pressed="confirmed && fixture.owner === 'music'"
        :disabled="!!pending || !allowed('release')"
        :title="copy.releaseHint"
        @click="perform('release', $event)"
      >
        <UIIcon name="music" :size="13" />{{ copy.music }}
      </button>
      <button
        type="button" class="fixture-control-mode__choice" data-op="takeover"
        :aria-pressed="confirmed && fixture.owner !== 'music'"
        :disabled="!!pending || !allowed('takeover')"
        :title="copy.captureHint"
        @click="perform('takeover', $event)"
      >
        <UIIcon name="sliders" :size="13" />{{ copy.manual }}
      </button>
    </div>
    <div v-if="fixture.autoHead" class="fixture-control-mode__head">
      <!-- Wrapper: a disabled button gets no hover, so the tooltip sits on the span. -->
      <span v-tippy="headHint" class="fixture-control-mode__head-wrap">
      <button
        type="button" class="fixture-control-mode__choice" data-op="head-auto"
        :aria-pressed="headAutoActive"
        :aria-describedby="headDescription"
        :disabled="!!pending || !canStartHeadAuto"
        @click="perform('auto', $event)"
      >
        <UIIcon name="arrows-move" :size="13" />{{ copy.headAuto }}
      </button>
      </span>
      <!-- The hint changes with state; inline it made the row jump. It lives in the tooltip. -->
      <small class="fixture-control-mode__head-scope">{{ headScope }}</small>
      <span :id="headDescription" class="sr-only">{{ headScope }} · {{ headHint }}</span>
    </div>
    <p class="fixture-control-mode__state" role="status" :data-owner="confirmed ? fixture.owner : undefined">
      <UIIcon :name="pending || fixture.transitioning ? 'hourglass-split' : confirmed ? 'check-circle' : 'plug'" :size="13" />
      {{ pending ? copy.pending[pending] : !confirmed ? copy.offline : fixture.transitioning ? copy.transitioning
        : fixture.owner === 'music' && fixture.autoHead?.enabled ? copy.directAutoActive : copy.owner[fixture.owner] }}
    </p>
    <p v-if="error" class="fixture-control-mode__error" role="alert">{{ copy.errors[error] }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { useManualStrings } from '../../i18n/manualFixtures'
import { allowedManualOp, manualAddress, manualTargetKey, useFixtureManualControl, type ManualTarget } from '../../services/manualControl'
import './FixtureControlMode.scss'

const props = defineProps<{ target: ManualTarget }>()
const copy = useManualStrings()
const control = useFixtureManualControl()
const key = computed(() => manualTargetKey(props.target))
const fixture = computed(() => control?.fixtures.value.find(item => manualTargetKey(item.target) === key.value))
const headDescription = useId() + '-head-scope'
const headScope = computed(() => {
  const address = props.target.address
  const slot = (n: number) => 'A' + String(n).padStart(3, '0')
  return slot(address) + '/' + slot(address + 1)
})
const confirmed = computed(() => control?.snapshot.value?.connected === true)
const pending = computed(() => control?.pending.get(key.value))
const error = computed(() => control?.errors.get(key.value))
const canStartHeadAuto = computed(() => fixture.value?.owner === 'music' && allowed('auto'))
const headAutoActive = computed(() => confirmed.value && fixture.value?.owner === 'music' &&
  fixture.value?.transitioning !== true && fixture.value?.autoHead?.enabled === true)
const headHint = computed(() => fixture.value?.owner !== 'music' ? copy.value.headAutoReturn
  : canStartHeadAuto.value || headAutoActive.value ? copy.value.headAutoSession : copy.value.headAutoConfirm)

function allowed(op: 'takeover' | 'release' | 'auto') {
  return !!fixture.value && allowedManualOp(control?.snapshot.value ?? null, fixture.value, op)
}

function perform(op: 'takeover' | 'release' | 'auto', event: Event) {
  if (!event.isTrusted || pending.value || !allowed(op) || (op === 'auto' && !canStartHeadAuto.value)) return
  void control?.run(props.target, op)
}
</script>
