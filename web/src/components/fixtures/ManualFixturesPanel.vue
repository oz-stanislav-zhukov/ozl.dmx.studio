<template>
  <div class="panel manual-console">
    <h1 class="sr-only">{{ title.title }}</h1>
    <p v-if="!banks.length" class="empty-state"><UIIcon name="lamp" /><span>{{ connected ? copy.none : copy.offline }}</span></p>
    <ManualBank
      v-for="bank in banks" :key="bank.fixture.index + ':' + bank.fixture.address" :bank="bank"
      :frame="frames.get(bank.fixture.universe) ?? EMPTY_FRAME" :connected="connected" :running="status?.running === true"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UIIcon from '../../shared/ui/UIIcon.vue'
import ManualBank from './ManualBank.vue'
import { useManualConsoleStrings } from '../../i18n/manualConsole'
import { useManualStrings } from '../../i18n/manualFixtures'
import { useFixtureManualControl } from '../../services/manualControl'
import type { HelperStatus } from '../../services/types'
import { EMPTY_FRAME, monitorFrames } from '../monitor/monitorData'
import { manualBanks } from './manualStrips'
import './ManualFixturesPanel.scss'

const props = withDefaults(defineProps<{ status?: HelperStatus | null; connected?: boolean }>(), { status: null, connected: false })
const copy = useManualConsoleStrings()
const title = useManualStrings()
const { locale } = useI18n()
const control = useFixtureManualControl()
const banks = computed(() => manualBanks(props.status, control?.fixtures.value ?? [], locale.value))
const frames = computed(() => monitorFrames(props.status, props.connected))
</script>
