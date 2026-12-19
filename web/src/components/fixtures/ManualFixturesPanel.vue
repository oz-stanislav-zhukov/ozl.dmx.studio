<template>
  <div class="panel manual-console">
    <h1 class="sr-only">{{ title.title }}</h1>
    <p v-if="!banks.length" class="empty-state"><UIIcon name="lamp" /><span>{{ connected ? copy.none : copy.offline }}</span></p>
    <BindBar :banks="banks" :frames="frames" :ready="connected && status?.running === true" />
    <ManualBank
      v-for="bank in banks" :key="bank.fixture.index + ':' + bank.fixture.address" :bank="bank"
      :frame="frames.get(bank.fixture.universe) ?? EMPTY_FRAME" :connected="connected" :running="status?.running === true"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import BindBar from '../binds/BindBar.vue'
import ManualBank from './ManualBank.vue'
import { useManualConsoleStrings } from '../../i18n/manualConsole'
import { useManualStrings } from '../../i18n/manualFixtures'
import { useFixtureManualControl } from '../../services/manualControl'
import type { HelperStatus } from '../../services/types'
import { EMPTY_FRAME, monitorFrames } from '../monitor/monitorData'
import { midiKeysKey } from '../../services/midiKeys'
import { manualBanks, type ManualBankView } from './manualStrips'
import './ManualFixturesPanel.scss'

const props = withDefaults(defineProps<{ status?: HelperStatus | null; connected?: boolean }>(), { status: null, connected: false })
const copy = useManualConsoleStrings()
const title = useManualStrings()
const { locale } = useI18n()
const control = useFixtureManualControl()
// The section stays in memory; out of sight it stops following the status.
const visible = ref(true)
const banks = computed<ManualBankView[]>(previous => previous && !visible.value ? previous : manualBanks(props.status, control?.fixtures.value ?? [], locale.value))
const frames = computed(() => monitorFrames(props.status, props.connected))

const midi = inject(midiKeysKey, null)
function stopLearning(event?: KeyboardEvent) {
  if (midi && (!event || event.key === 'Escape')) midi.learning.value = ''
}
function leave() {
  visible.value = false
  window.removeEventListener('keydown', stopLearning)
  stopLearning()
}
function enter() {
  visible.value = true
  window.addEventListener('keydown', stopLearning)
}
onMounted(() => {
  void midi?.connect()
  enter()
})
onActivated(enter)
onDeactivated(leave)
onBeforeUnmount(leave)
</script>
