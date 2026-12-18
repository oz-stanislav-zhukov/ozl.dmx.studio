import { computed, createApp, h, shallowRef } from 'vue'
import 'bootstrap-icons/font/bootstrap-icons.css'
import ManualFixturesPanel from '../../src/components/fixtures/ManualFixturesPanel.vue'
import FixtureControlMode from '../../src/components/fixtures/FixtureControlMode.vue'
import { i18n } from '../../src/i18n'
import { createFixtureManualControl, fixtureManualKey, manualTargetKey,
  type ManualCommand, type ManualError, type ManualFixtureState, type ManualResult, type ManualSnapshot,
} from '../../src/services/manualControl'
import { defaultConfig } from '../../src/services/defaults'
import type { HelperStatus, Profile } from '../../src/services/types'
import headProfile from '../../../profiles/bekboes-dw-8bll-18ch.json'
import spiderProfile from '../../../profiles/mini-spider-show-15ch.json'
import { vUIInteraction } from '../../src/shared/ui/interactions'
import '../../src/styles/main.scss'

const make = (universe: number, address: number, profile: string, owner: ManualFixtureState['owner']): ManualFixtureState => ({
  target: { patchRevision: 'qa-patch', universe, address, profile },
  owner,
  fields: {
    intensity: { min: 0, max: 255, value: 72 },
    red: { min: 0, max: 255, value: 44 },
    green: { min: 0, max: 255, value: 124 },
    blue: { min: 0, max: 255, value: 200 },
    white: { min: 0, max: 180, value: 60 },
    pan: { min: 300, max: 60415, value: 30000 },
    tilt: { min: 600, max: 55000, value: 18000 },
  },
  allowed: { capture: true, release: true, write: true, motion: false },
})
const live: ManualSnapshot = {
  capability: 1, connected: true, running: true,
  fixtures: [make(1, 16, 'BEKBOES DW-8BLL 18CH', 'music'), make(1, 1, 'LED Mini Spider 15CH Show', 'manual-other')],
}
const snapshot = shallowRef<ManualSnapshot | null>(null)
const status = computed<HelperStatus | null>(() => {
  const state = snapshot.value
  if (!state) return null
  const customProfiles = {
    [headProfile.name]: headProfile as Profile, [spiderProfile.name]: spiderProfile as Profile,
  }
  const frames: Record<string, number[]> = { '1': Array<number>(512).fill(0) }
  for (const fixture of state.fixtures) {
    const channels = customProfiles[fixture.target.profile]?.channels ?? []
    for (const [i, channel] of channels.entries()) {
      const key = channel.source as keyof ManualFixtureState['fields']
      const byte = fixture.fields[key]?.value
      if (typeof byte === 'number') frames['1']![fixture.target.address - 1 + i] = Math.min(255, byte)
    }
  }
  return {
    patchRevision: 'qa-patch',
    running: state.running,
    error: '',
    capabilities: { fixtureManual: 1 },
    config: { ...defaultConfig(), customProfiles, patch: state.fixtures.map(({ target }) => ({
      address: target.address, universe: target.universe, profile: target.profile,
    })) },
    frames,
    profiles: Object.fromEntries(Object.entries(customProfiles).map(([key, p]) => [key, p.channels.map(c => c.label || c.source)])),
  }
})
const requests: ManualCommand[] = []
let pending: { command: ManualCommand; done: (r: ManualResult) => void } | null = null
const control = createFixtureManualControl({
  snapshot,
  execute(command) {
    requests.push(command)
    return new Promise(done => { pending = { command, done } })
  },
})

function settle(error?: ManualError) {
  if (!pending) return
  const { command, done } = pending
  pending = null
  if (error) { done({ ok: false, error }); return }
  if (!snapshot.value) { done({ ok: false, error: 'offline' }); return }
  const fixtures = snapshot.value.fixtures.map(f => {
    if (manualTargetKey(command.target) !== manualTargetKey(f.target)) return f
    if (command.op === 'takeover') return { ...f, owner: 'manual-self' as const }
    if (command.op === 'release') return { ...f, owner: 'music' as const }
    const next = { ...f.fields }
    for (const field of ['intensity','red','green','blue','white','pan','tilt'] as const) {
      const range = next[field]
      if (range && command.values[field] !== undefined) next[field] = { ...range, value: command.values[field]! }
    }
    return { ...f, fields: next }
  })
  snapshot.value = { ...snapshot.value, fixtures }
  done({ ok: true })
}

function patch(state: Partial<ManualSnapshot>) {
  if (snapshot.value) snapshot.value = { ...snapshot.value, ...state }
}

Object.assign(window, { qaManual: { start: () => { snapshot.value = structuredClone(live) }, requests, settle, patch,
  motionAllowed(value: boolean) {
    patch({ fixtures: snapshot.value?.fixtures.map(f => ({ ...f, allowed: { ...f.allowed, motion: value } })) })
  },
} })
const locale = new URLSearchParams(location.search).get('lang') ?? 'ru'
i18n.global.locale.value = locale === 'en' ? 'en' : 'ru'
const app = createApp({
  setup() {
    return () => h('div', [
      h(ManualFixturesPanel, { status: status.value, connected: snapshot.value?.connected ?? false }),
      h('aside', { 'data-qa-mirror': true, hidden: true }, h(FixtureControlMode, { target: live.fixtures[0]!.target })),
    ])
  },
})
app.use(i18n)
app.directive('ui-interaction', vUIInteraction)
app.provide(fixtureManualKey, control)
app.mount('#app')
