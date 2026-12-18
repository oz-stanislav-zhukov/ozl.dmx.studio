import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type ComputedRef } from 'vue'
import { getConnection } from '../../services/connection'
import { sameStageFixture, sameStagePoint, stageFixtureInPatch } from '../../services/fixturePositionWire'
import type { useShowStore } from '../../stores/show'
import type { MonitorFixture } from './monitorData'
import {
  decodeStageViewBook, pointsForStageView, stagePatchEpoch, stagePointOverrides, stageViewScope, stageViewStorageKey,
  withStageView, withStageViewPositions, type StageViewBook, type StageViewMove,
} from './stageViewLayout'

export type LayoutFeedback = 'confirmed' | 'session' | 'conflict' | 'reset'
export type LayoutAvailability = 'layoutReady' | 'layoutWaiting' | 'layoutOffline' | 'layoutUnbound'

function localBook(): StageViewBook {
  try { return decodeStageViewBook(localStorage.getItem(stageViewStorageKey)) } catch { return [] }
}

export function useMonitorPositionSave(show: ReturnType<typeof useShowStore>, fixtures: ComputedRef<readonly MonitorFixture[]>) {
  const book = shallowRef(localBook())
  const feedback = ref<LayoutFeedback | null>(null)
  const epoch = computed(() => stagePatchEpoch(show.status?.patchRevision))
  const binding = shallowRef<{ epoch: string; scope: string } | null>(null)
  const ready = ref(false)
  const waiting = ref(false)
  let notice: ReturnType<typeof setTimeout> | undefined

  watch([() => show.connected, epoch], async ([online, revision], _, onCleanup) => {
    let canceled = false
    onCleanup(() => { canceled = true })
    ready.value = waiting.value = false
    feedback.value = null
    if (binding.value?.epoch !== revision) binding.value = null
    if (!online || !revision) return
    waiting.value = true
    try {
      // This is a read only at entry/reconnect/patch epoch change, not a
      // second status poll, and never an action on move or release.
      const scope = await stageViewScope(await getConnection(), revision)
      if (!canceled && show.connected && epoch.value === revision && scope) {
        binding.value = { epoch: revision, scope }
        ready.value = true
      }
    } catch { /* An unidentified route stays view-only. */ }
    finally { if (!canceled) waiting.value = false }
  }, { immediate: true })

  const scope = computed(() => {
    const current = binding.value
    return current?.epoch === epoch.value && (!show.connected || ready.value) ? current.scope : null
  })
  const currentPoints = computed(() => pointsForStageView(book.value, scope.value))
  const stageFixtures = computed(() => withStageViewPositions(fixtures.value, currentPoints.value))
  const availability = computed<LayoutAvailability>(() => {
    if (show.loading || waiting.value) return 'layoutWaiting'
    if (!show.connected || !show.status) return 'layoutOffline'
    return ready.value && scope.value ? 'layoutReady' : 'layoutUnbound'
  })
  const editRevision = computed(() => {
    if (availability.value !== 'layoutReady') return null
    const actual = show.status?.fixturePositionRevision
    const current = typeof actual === 'string' && /^[a-f0-9]{32}\.[a-z0-9]{1,13}$/i.test(actual) ? actual : ''
    return scope.value + ':' + current
  })
  const canReset = computed(() => !!editRevision.value && stageFixtures.value !== fixtures.value)

  function say(result: LayoutFeedback) {
    clearTimeout(notice)
    feedback.value = result
    notice = setTimeout(() => { feedback.value = null }, 2800)
  }

  function save(updated: StageViewBook) {
    book.value = updated
    try {
      localStorage.setItem(stageViewStorageKey, JSON.stringify(updated))
      return true
    } catch { return false }
  }

  function move(next: StageViewMove) {
    const key = scope.value
    const current = stageFixtures.value.filter(item => sameStageFixture(item, next.fixture))
    const applied = stageFixtureInPatch(show.status, next.fixture)
    if (!key || !editRevision.value || editRevision.value !== next.revision || !applied ||
        current.length !== 1 || !sameStagePoint(current[0]?.position, next.from)) {
      say('conflict')
      return
    }
    if (sameStagePoint(next.from, next.position)) return
    const points = stagePointOverrides(currentPoints.value, next.fixture, applied, next.position)
    if (!points) { say('conflict'); return }
    say(save(withStageView(book.value, key, points)) ? 'confirmed' : 'session')
  }

  function reset() {
    const key = scope.value
    if (!key || !canReset.value) return
    say(save(withStageView(book.value, key, [])) ? 'reset' : 'session')
  }

  function onStorage(event: StorageEvent) {
    if (event.key === stageViewStorageKey) book.value = decodeStageViewBook(event.newValue)
  }

  onMounted(() => window.addEventListener('storage', onStorage))
  onBeforeUnmount(() => {
    clearTimeout(notice)
    window.removeEventListener('storage', onStorage)
  })
  return { stageFixtures, editRevision, availability, feedback, canReset, move, reset }
}
