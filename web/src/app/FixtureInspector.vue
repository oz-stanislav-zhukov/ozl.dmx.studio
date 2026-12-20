<template>
  <section class="inspector studio-inspector" aria-labelledby="studio-fixture-name">
    <header class="studio-inspector__heading">
      <UIIcon name="lamp" :size="16" />
      <div class="studio-inspector__name">
        <p>{{ t('workbench.fixtureEdit') }}</p>
        <h2 id="studio-fixture-name">{{ fixture.name || fixture.profile || t('workbench.item') }}</h2>
      </div>
      <code v-if="dmxAddress" class="studio-inspector__address">{{ dmxAddress }}</code>
    </header>
    <div class="studio-inspector__field">
      <label for="studio-inspector-name">{{ t('fixtures.name') }}</label>
      <UIInput id="studio-inspector-name" :model-value="fixture.name ?? ''" :placeholder="fixture.profile" @update:model-value="setName" />
    </div>
    <div class="studio-inspector__field">
      <label for="studio-inspector-profile">{{ t('fixtures.profile') }}</label>
      <UISelect id="studio-inspector-profile" v-model="fixture.profile" :options="profileOptions" @update:model-value="onProfileChange" />
    </div>
    <details v-if="isBek" class="studio-inspector__profile-details">
      <summary>{{ t('fixtures.bekboesProfileDetails') }}</summary>
      <p>{{ t('fixtures.bekboesProvenance') }}</p>
    </details>
    <div class="studio-inspector__pair">
      <div class="studio-inspector__field">
        <label for="studio-inspector-universe">{{ t('fixtures.universe') }}</label>
        <UIInputNumber id="studio-inspector-universe" v-model="fixture.universe" :min="1" :max="32768" :step="1" />
      </div>
      <div class="studio-inspector__field">
        <label for="studio-inspector-address">{{ t('fixtures.address') }}</label>
        <UIInputNumber id="studio-inspector-address" v-model="fixture.address" :min="1" :max="512" :step="1" />
      </div>
    </div>
    <div class="studio-inspector__position" role="group" aria-labelledby="studio-inspector-position">
      <span id="studio-inspector-position">{{ t('fixtures.position') }}</span>
      <div class="studio-inspector__pair">
        <div class="studio-inspector__coordinate">
          <label for="studio-inspector-x">{{ t('fixtures.x') }}</label>
          <UIInputNumber id="studio-inspector-x" :model-value="fixture.x ?? 0.5" @update:model-value="fixture.x = $event" :min="0" :max="1" :step="0.05" />
        </div>
        <div class="studio-inspector__coordinate">
          <label for="studio-inspector-y">{{ t('fixtures.y') }}</label>
          <UIInputNumber id="studio-inspector-y" :model-value="fixture.y ?? 0.5" @update:model-value="fixture.y = $event" :min="0" :max="1" :step="0.05" />
        </div>
      </div>
    </div>

    <!-- Repeat another fixture of the same profile, byte for byte. -->
    <div v-if="syncOptions.length > 1" class="studio-inspector__field">
      <label for="studio-inspector-sync">{{ t('fixtures.syncWith') }}</label>
      <UISelect id="studio-inspector-sync" :model-value="fixture.syncWith ?? ''" :options="syncOptions"
        aria-describedby="studio-inspector-sync-note" @update:model-value="setSync" />
      <p id="studio-inspector-sync-note" class="inspector__hint">{{ t('fixtures.syncHint') }}</p>
    </div>

    <!-- A Spider can hang as the mirror image of another one. -->
    <div v-if="isSpider" class="studio-inspector__safety">
      <div class="studio-inspector__motor">
        <label for="studio-inspector-mirror">{{ t('fixtures.mirror') }}</label>
        <div class="inspector__motor">
          <UISwitch id="studio-inspector-mirror" :model-value="fixture.mirror === true"
            aria-describedby="studio-inspector-mirror-note" @update:model-value="fixture.mirror = $event" />
          <span>{{ fixture.mirror === true ? t('common.yes') : t('common.no') }}</span>
        </div>
      </div>
      <p id="studio-inspector-mirror-note" class="inspector__hint">{{ t('fixtures.mirrorHint') }}</p>
    </div>

    <!-- Motor parking switch: canonical BEKBOES DW-8BLL 18CH only. -->
    <div v-if="isBek" class="studio-inspector__safety">
      <div class="studio-inspector__motor">
        <label for="studio-inspector-motion">{{ t('fixtures.motorMovement') }}</label>
        <div class="inspector__motor">
          <UISwitch
            id="studio-inspector-motion"
            :model-value="motionEnabled"
            :disabled="!motorParkingSupported"
            aria-describedby="studio-inspector-motor-note"
            @update:model-value="onMotionChange"
          />
          <span>{{ motionEnabled ? t('common.yes') : t('common.no') }}</span>
        </div>
      </div>
      <p id="studio-inspector-motor-note" class="inspector__hint">
        <strong v-if="appliedMotorPolicy !== null" data-motion-policy>
          {{ t(appliedMotorPolicy ? 'fixtures.motorPatchAllowed' : 'fixtures.motorPatchParked') }}.
        </strong>
        {{ motorParkingSupported ? t('fixtures.motorHint') : t('fixtures.motorUnsupported') }}
      </p>
    </div>

    <FixtureControlMode v-if="manualTarget" :target="manualTarget" />

    <div class="studio-inspector__actions">
      <p class="inspector__hint">{{ t('fixtures.subtitle') }}</p>
      <UIButton variant="danger" @click="remove">
        <UIIcon name="trash" :size="12" />{{ t('fixtures.remove') }}
      </UIButton>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../shared/ui/UIIcon.vue'
import UISelect from '../shared/ui/UISelect.vue'
import UIInput from '../shared/ui/UIInput.vue'
import UIInputNumber from '../shared/ui/UIInputNumber.vue'
import UISwitch from '../shared/ui/UISwitch.vue'
import UIButton from '../shared/ui/UIButton.vue'
import { useShowStore } from '../stores/show'
import { ensureProfileDefInDraft } from '../components/fixtures/profileDraft'
import { isCanonicalBekboes } from './bekboes'
import FixtureControlMode from '../components/fixtures/FixtureControlMode.vue'
import { useFixtureManualControl } from '../services/manualControl'

const props = defineProps<{ index: number }>()
const { t } = useI18n()
const show = useShowStore()

const fixture = computed(() => show.draft.patch[props.index]!)
const manual = useFixtureManualControl()
const manualTarget = computed(() => {
  const selected = fixture.value
  if (!selected) return undefined
  return manual?.fixtures.value.find(({ target }) =>
    target.universe === selected.universe && target.address === selected.address && target.profile === selected.profile,
  )?.target
})

const dmxAddress = computed(() => {
  const { universe, address } = fixture.value
  if (!Number.isInteger(universe) || universe < 1 || universe > 32768) return ''
  if (!Number.isInteger(address) || address < 1 || address > 512) return ''
  return `U${universe}/A${String(address).padStart(3, '0')}`
})

const profileOptions = computed(() => show.profiles.map(p => ({ value: p.name, label: `${p.name} (${p.width} CH)` })))

// Motor movement control only for the canonical BEKBOES DW-8BLL 18CH and
// only when the helper reports motor parking support (capabilities flag).
const isBek = computed(() => isCanonicalBekboes(fixture.value.profile))
const syncOptions = computed(() => [
  { value: '', label: t('fixtures.syncNone') },
  ...show.draft.patch.filter((other, i) => i !== props.index && other.profile === fixture.value.profile && !other.syncWith)
    .map(other => ({ value: other.universe + ':' + other.address, label: (other.name || other.profile) + ' · ' + other.universe + '.' + String(other.address).padStart(3, '0') })),
])
function setSync(value: string | number) {
  if (value) fixture.value.syncWith = String(value)
  else delete fixture.value.syncWith
}
function setName(value: string | number) {
  const name = String(value).slice(0, 40)
  if (name.trim()) fixture.value.name = name
  else delete fixture.value.name
}
const isSpider = computed(() => fixture.value.profile === 'LED Mini Spider 15CH Show')
const motorParkingSupported = computed(() => show.status?.capabilities?.motorParking === 1)
const motionEnabled = computed(() => fixture.value.motionEnabled === true)
const appliedMotorPolicy = computed(() => {
  if (!show.connected || !motorParkingSupported.value) return null
  const { universe, address, profile } = fixture.value
  const applied = show.status?.config.patch?.find(f => f.universe === universe && f.address === address && f.profile === profile)
  return applied ? applied.motionEnabled === true : null
})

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