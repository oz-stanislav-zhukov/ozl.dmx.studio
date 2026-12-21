<template>
  <div class="panel studio-workspace light-looks">
    <WorkspaceHeader icon="stars" :title="copy.title" :subtitle="copy.subtitle" />
    <p v-if="error" class="light-looks__error" role="alert">{{ error }}</p>
    <div v-if="!specs.length" class="empty-state">
      <UIIcon name="stars" /><span>{{ show.connected ? copy.unsupported : copy.offline }}</span>
    </div>
    <div v-else-if="!shown.length" class="empty-state"><UIIcon name="lamp" /><span>{{ copy.none }}</span></div>
    <div v-else class="light-looks__devices" :class="{ 'light-looks__devices--one': shown.length === 1 }">
      <section v-for="device in shown" :key="device.id" class="light-looks__device" :class="{ 'light-looks__device--mode': device.id === 'mode' }" :aria-label="copy.devices[device.id]">
        <header class="light-looks__head">
          <h2>{{ copy.devices[device.id] ?? device.id }}</h2>
          <UIButton variant="quiet" :disabled="!show.connected || !device.specs.some(changed)" @click="reset(device.specs)">
            <UIIcon name="refresh" :size="12" />{{ copy.reset }}
          </UIButton>
        </header>
        <div class="light-looks__groups">
          <div v-for="group in device.groups" :key="group.id" class="light-looks__group" role="group" :aria-label="title(group.id)">
            <h3>
              {{ title(group.id) }}
              <span v-if="playing(group.id)" class="light-looks__live" role="img" :aria-label="copy.now" v-tippy="{ content: copy.now, theme: 'ozl' }" />
            </h3>
            <div v-for="spec in group.specs" :key="spec.key" class="light-looks__row">
              <span
                class="light-looks__label" :class="{ 'light-looks__label--live': rowPlaying(spec.key) }"
                v-tippy="copy.hints[spec.key] ? { content: copy.hints[spec.key], theme: 'ozl', placement: 'top-start' } : { content: '', onShow: () => false }"
              >{{ label(spec.key) }}</span>
              <div class="light-looks__control">
              <UISlider
                :model-value="value(spec)" :min="spec.min" :max="spec.max" :step="spec.step" :disabled="!show.connected"
                :aria-label="title(group.id) + ': ' + label(spec.key)" :aria-valuetext="text(spec, value(spec))"
                @update:model-value="v => set(spec, v ?? spec.def)"
              />
              <i
                v-if="sense(spec) !== null" class="light-looks__sense" :style="{ '--at': (sense(spec)! - spec.min) / (spec.max - spec.min) }"
                role="img" :aria-label="copy.sense.replace('{value}', text(spec, sense(spec)!))"
              />
              </div>
              <button
                type="button" class="light-looks__value" :class="{ 'light-looks__value--changed': changed(spec) }"
                :disabled="!changed(spec) || !show.connected"
                :aria-label="copy.back.replace('{value}', text(spec, spec.def))"
                v-tippy="{ content: copy.back.replace('{value}', text(spec, spec.def)), theme: 'ozl', placement: 'left' }"
                @click="set(spec, spec.def)"
              >{{ text(spec, value(spec)) }}</button>
            </div>
          </div>
        </div>
      </section>
      <SyncCover v-if="leader" :leader="leader" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISlider from '../../shared/ui/UISlider.vue'
import WorkspaceHeader from '../overview/WorkspaceHeader.vue'
import { useLightLooksStrings } from '../../i18n/lightLooks'
import { useShowTuning, type TuningSpec } from '../../services/showTuning'
import { useShowStore } from '../../stores/show'
import './LightLooksPanel.scss'
import SyncCover from '../fixtures/SyncCover.vue'
import { syncLeader } from '../../services/fixtureSync'

// fixture: patch row picked in the sidebar, null for the shared switching
// rules. all: no sidebar to pick from, so show everything.
const props = defineProps<{ fixture: number | null; all: boolean }>()
const show = useShowStore()
const copy = useLightLooksStrings()
const { specs, value, changed, set, reset, error } = useShowTuning(show)

// Keys read device.group.value; the helper's order is the order on screen.
const devices = computed(() => {
  const out: { id: string; specs: TuningSpec[]; groups: { id: string; specs: TuningSpec[] }[] }[] = []
  for (const spec of specs.value) {
    const [id = '', part = ''] = spec.key.split('.')
    let device = out.find(d => d.id === id)
    if (!device) out.push(device = { id, specs: [], groups: [] })
    device.specs.push(spec)
    const groupId = id + '.' + part
    const group = device.groups.find(g => g.id === groupId)
    if (group) group.specs.push(spec)
    else device.groups.push({ id: groupId, specs: [spec] })
  }
  return out
})
// A follower only repeats its leader: its looks do not reach it.
const leader = computed(() => props.all || props.fixture === null ? null : syncLeader(show.draft.patch, show.draft.patch[props.fixture]))
const families: Record<string, string> = { 'LED Mini Spider 15CH Show': 'spider', 'BEKBOES DW-8BLL 18CH': 'bek', 'RGB Strobe 7CH': 'strobe' }
const shown = computed(() => {
  if (props.all) return devices.value
  const row = props.fixture === null ? undefined : show.draft.patch[props.fixture]
  const id = row ? families[row.profile] : 'mode'
  return devices.value.filter(device => device.id === id)
})
// Where the music is now, on the same scale as the threshold beside it.
function sense(spec: TuningSpec): number | null {
  const v = show.connected ? show.status?.showSenses?.[spec.key] : undefined
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(spec.min, Math.min(spec.max, v)) : null
}
const title = (id: string) => copy.value.groups[id] ?? id
const label = (key: string) => copy.value.rows[key] ?? copy.value.rows[key.split('.').pop()!] ?? key

const looks = computed(() => show.connected ? show.status?.showLooks ?? {} : {})
const playing = (groupId: string) => looks.value.bek !== undefined && groupId === 'mode.' + looks.value.bek || looks.value.spider !== undefined && groupId === 'spider.' + looks.value.spider ||
  looks.value.strobe !== undefined && groupId === 'strobe.' + looks.value.strobe
function rowPlaying(key: string) {
  const [device, group, row] = key.split('.')
  return device === 'bek' && (group === 'head' || group === 'panel') && row === (looks.value.spin ?? looks.value.bek)
}

function text(spec: TuningSpec, v: number): string {
  const digits = Math.max(0, -Math.floor(Math.log10(spec.step) + 1e-9))
  const unit = spec.unit === '%' ? '%' : copy.value.units[spec.unit]
  return v.toFixed(digits) + (unit === undefined ? '' : unit.startsWith('/') || unit === '%' || unit === '×' ? unit : ' ' + unit)
}
</script>
