<template>
  <section class="section ny27-orders" aria-labelledby="ny27-orders-title" data-ny27-orders>
    <header class="section__header ny27-orders__header">
      <div class="ny27-orders__heading">
        <h2 id="ny27-orders-title"><UIIcon name="list-task" :size="15" />{{ labels.title }}</h2>
        <span v-if="lastSync !== undefined && !issue" class="ny27-orders__sync" data-orders-synced
          :title="copy.synced + ' ' + shortTime.format(lastSync)">
          <i v-if="live" class="ny27-orders__live" aria-hidden="true" />{{ live ? copy.live : copy.synced }}
          <time :datetime="iso(lastSync)">{{ shortTime.format(lastSync) }}</time>
        </span>
      </div>
      <MusicPicker :model-value="preferred" @pick="choose" />
      <UIButton variant="quiet" :aria-label="labels.apps" v-tippy="labels.apps" @click="$emit('apps')">
        <UIIcon name="gear" :size="14" />
      </UIButton>
      <UIButton
        v-if="api" variant="quiet" :busy="reading && lastSync === undefined" :disabled="reading || !!pending || paused"
        :aria-label="copy.refresh" v-tippy="copy.refresh" data-orders-refresh @click="refresh"
      >
        <UIIcon name="refresh" :size="14" />
      </UIButton>
    </header>

    <div class="ny27-orders__body">
      <form class="ny27-search" @submit.prevent="manualSearch">
        <UIIcon name="search" :size="14" />
        <input v-model="manual" :aria-label="labels.placeholder" :placeholder="labels.placeholder"
          maxlength="256" autocomplete="off" data-query-title />
        <UIButton v-if="manual" variant="quiet" :aria-label="labels.clearQuery" @click="manual = ''">
          <UIIcon name="x-lg" :size="12" />
        </UIButton>
        <UIButton type="submit" :disabled="!manual.trim()">{{ labels.search }}</UIButton>
      </form>
      <div v-if="paused" class="ny27-orders__empty" role="status">{{ copy.paused }}</div>
      <template v-else-if="!api || (issue && lastSync === undefined)">
        <div class="ny27-orders__empty" :role="api ? 'alert' : 'status'" data-orders-unavailable>
          <UIIcon :name="api ? 'shield-lock' : 'display'" :size="20" />
          <p>{{ issue ? errorText(issue) : copy.noDesktop }}</p>
          <div class="ny27-orders__buttons">
            <UIButton v-if="api && supportsSettings" data-orders-settings @click="$emit('access-settings')">
              <UIIcon name="gear" :size="13" />{{ copy.connect }}
            </UIButton>
            <a
              v-ui-interaction class="ui-button ui-button--quiet" :href="ny27AdminUrl" target="_blank"
              rel="noopener noreferrer" data-orders-backup
            >
              {{ copy.backup }}<UIIcon name="box-arrow-up-right" :size="12" />
            </a>
          </div>
        </div>
      </template>
      <div v-else-if="lastSync === undefined" class="ny27-orders__loading" role="status" data-orders-loading>
        <p>{{ copy.connecting }}</p>
        <div v-for="n in 3" :key="n" class="ny27-orders__skeleton" aria-hidden="true">
          <i /><i /><i />
        </div>
      </div>
      <template v-else>
        <div v-if="issue && (action?.type !== 'failed' || action.code !== issue)" class="ny27-orders__notice ny27-orders__notice--warning" role="status" data-orders-stale>
          <UIIcon name="warning" :size="14" />
          <span>{{ errorText(issue) }} {{ copy.stale }}</span>
        </div>

        <div v-if="api?.setTrack" class="ny27-orders__auto">
          <span v-if="offline && autoFind" role="status"><UIIcon name="plug" :size="12" />{{ copy.waiting }}</span>
          <UISwitch v-model="autoFind" :tooltip="copy.autoHint">{{ copy.auto }}</UISwitch>
          <UISwitch v-model="autoLoad" :disabled="!autoFind" :tooltip="copy.loadHint">{{ copy.load }}</UISwitch>
        </div>

        <UITabStrip
          :model-value="tab" :items="tabs" :label="copy.listLabel" variant="tool"
          @update:model-value="selectTab"
        />

        <div
          v-if="action" class="ny27-orders__notice"
          :class="{ 'ny27-orders__notice--warning': action.type === 'failed' }"
          :role="action.type === 'failed' ? 'alert' : 'status'" data-orders-action
        >
          <UIIcon :name="action.type === 'failed' ? 'warning' : action.type === 'deleted' ? 'trash' : 'check'" :size="14" />
          <span v-if="action.type === 'deleted'">{{ copy.deleted }}: <bdi>{{ action.order.title }}</bdi></span>
          <span v-else-if="action.type === 'failed'">{{ errorText(action.code) }}<template v-if="issue === action.code"> {{ copy.stale }}</template></span>
          <span v-else>{{ copy.done[action.order.status] }}: <bdi>{{ action.order.title }}</bdi></span>
          <UIButton
            v-if="canUndo" variant="quiet" :disabled="!fresh || reading || !!pending" data-orders-undo
            @click="undo"
          >
            <UIIcon name="arrow-counterclockwise" :size="13" />{{ copy.restore }}
          </UIButton>
        </div>

        <div
          id="ny27-orders-list" ref="listPanel" role="tabpanel" tabindex="-1"
          :aria-label="copy[tab]" class="ny27-orders__list" :aria-busy="reading && !rows.length"
        >
          <div v-if="!visible.length" class="ny27-orders__empty" data-orders-empty>
            <UIIcon :name="tab === 'queued' ? 'music-note-list' : tab === 'played' ? 'check2-all' : 'archive'" :size="19" />
            <p>{{ copy.absent[tab] }}</p>
          </div>
          <ol v-else class="ny27-orders__rows" :class="{ 'ny27-orders__rows--track': showsTracks }">
            <li
              v-for="(row, index) in visible" :key="row.id" :data-order-id="row.id"
              class="ny27-orders__row" tabindex="-1"
            >
              <span class="ny27-orders__index" aria-hidden="true">{{ index + 1 }}</span>
              <button type="button" class="ny27-orders__track" :aria-label="copy.find + ' · ' + row.artist + ' · ' + row.title" @click="find(row)">
                <strong :title="row.title"><bdi>{{ row.title }}</bdi></strong>
                <span
                  v-if="tab === 'queued' && duplicates.has(row.id)" class="ny27-orders__duplicate"
                  :title="copy.duplicateHint"
                >{{ copy.duplicate }}</span>
                <span class="ny27-orders__artist" :title="row.artist"><bdi>{{ row.artist }}</bdi></span>
              </button>
              <OrderTrackBadge v-if="showsTracks" class="ny27-orders__state" :track="tracks.get(row.id)" />
              <div class="ny27-orders__meta">
                <span :title="row.name"><bdi>{{ row.name }}</bdi></span>
                <time v-if="iso(row.createdAt)" :datetime="iso(row.createdAt)">{{ requestTime.format(row.createdAt) }}</time>
              </div>
              <div class="ny27-orders__buttons ny27-orders__row-actions">
                <UIButton
                  v-if="showsTracks && again(row)" variant="quiet" :aria-label="again(row) + ': ' + row.title"
                  v-tippy="again(row)" data-order-load
                  @click="work(row, { force: true, load: tracks.get(row.id)?.state !== 'missing' })"
                >
                  <UIIcon :name="tracks.get(row.id)?.state === 'found' ? 'send' : 'arrow-clockwise'" :size="14" />
                </UIButton>
                <UIButton
                  variant="quiet"
                  :aria-label="copy.find + ': ' + row.title" v-tippy="copy.find"
                  data-order-find @click="find(row)"
                >
                  <UIIcon name="search" :size="14" />
                </UIButton>
                <template v-if="tab === 'queued'">
                  <UIButton
                    variant="quiet" :busy="isPending(row, 'played')" :disabled="!canChange"
                    :aria-label="copy.markPlayed + ': ' + row.title"
                    data-order-played @click="move(row, 'played', $event)"
                  >
                    <UIIcon name="check" :size="14" />
                    <span>{{ copy.markShort }}</span>
                  </UIButton>
                  <UIButton
                    v-if="!canDelete"
                    variant="quiet" :busy="isPending(row, 'canceled')" :disabled="!canChange"
                    :aria-label="copy.remove + ': ' + row.title" v-tippy="copy.remove"
                    data-order-remove @click="move(row, 'canceled', $event)"
                  >
                    <UIIcon name="archive" :size="14" />
                  </UIButton>
                </template>
                <UIButton
                  v-else variant="quiet" :busy="isPending(row, 'queued')" :disabled="!canChange"
                  :aria-label="copy.restore + ': ' + row.title" v-tippy="copy.restore"
                  data-order-restore @click="move(row, 'queued', $event)"
                >
                  <UIIcon name="arrow-counterclockwise" :size="14" />
                </UIButton>
                <UIButton
                  v-if="canDelete" :variant="confirming === row.id ? 'danger' : 'quiet'"
                  :busy="isPending(row, 'deleted')" :disabled="!canChange"
                  :aria-label="(confirming === row.id ? copy.confirmDelete : copy.delete) + ': ' + row.title"
                  v-tippy="confirming === row.id ? copy.confirmHint : copy.delete"
                  class="ny27-orders__delete" data-order-delete @click="askDelete(row)" @blur="cancelDelete(row)"
                >
                  <UIIcon name="trash" :size="14" />
                  <span v-if="confirming === row.id">{{ copy.confirmDelete }}</span>
                </UIButton>
              </div>
            </li>
          </ol>
          <UIButton
            v-if="group.length > visible.length" class="ny27-orders__more" variant="quiet"
            @click="limit += PAGE_SIZE"
          >{{ copy.more }} ({{ group.length - visible.length }})</UIButton>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, toRef, watch } from 'vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UITabStrip from '../../shared/ui/UITabStrip.vue'
import UISwitch from '../../shared/ui/UISwitch.vue'
import MusicPicker from './MusicPicker.vue'
import OrderTrackBadge from './OrderTrackBadge.vue'
import { orderQuery } from './orderMatch'
import { autoFind, autoLoad, offline, tracks, work } from './orderTracks'
import { arrivedOrders, shareOrders } from './ordersWatch'
import { choose, preferred, useMusicCopy } from './music'
import { ny27RequestDraft } from '../ny27requests/ny27RequestsDraft'
import { ny27AdminUrl } from './ny27'
import { getNy27AdminControl } from './ny27AdminSettings'
import {
  getNy27OrdersControl, nextNy27OrderId, ny27DuplicateRequests, ny27OrderGroup,
  type Ny27Order, type Ny27OrderCode, type Ny27OrderStatus,
} from './ny27OrdersApi'
import { useNy27OrdersCopy } from './ny27OrdersCopy'
import { useNy27Orders } from './useNy27Orders'
import './Ny27OrdersWorkbench.scss'

const props = defineProps<{ paused: boolean }>()
const emit = defineEmits<{ 'access-settings': []; apps: []; find: [query: string, order?: Ny27Order] }>()
const labels = useMusicCopy()
const manual = ref('')
// Admin prefill is a draft. Only a user action can send it to a provider.
watch(ny27RequestDraft.prefilled, value => {
  if (!value) return
  const { artist, title } = ny27RequestDraft.query
  manual.value = [artist,title].filter(Boolean).join(' ')
  ny27RequestDraft.prefilled.value = false
}, { immediate: true })
function manualSearch() { if (manual.value.trim()) emit('find',manual.value.trim()) }

const PAGE_SIZE = 40
const MODES = ['queued', 'played', 'canceled'] as const
const api = getNy27OrdersControl()
const supportsSettings = !!getNy27AdminControl()
const { rows, lastSync, issue, reading, pending, action, fresh, refresh, setStatus, remove, canDelete } =
  useNy27Orders(api, toRef(props, 'paused'))
const live = !!api?.onChanged
const confirming = ref<string>()
let confirmTimer: number | undefined
const { language, copy } = useNy27OrdersCopy()

const listPanel = ref<HTMLElement>()
const tab = ref<Ny27OrderStatus>('queued')
const limit = ref(PAGE_SIZE)
const grouped = computed(() => ({
  queued: ny27OrderGroup(rows.value, 'queued'),
  played: ny27OrderGroup(rows.value, 'played'),
  canceled: ny27OrderGroup(rows.value, 'canceled'),
}))
// The search runs in the background for the whole Studio (ordersWatch);
// while this tab is open, its list is the one both use.
watch(rows, value => { if (fresh.value) shareOrders(value) })
const showsTracks = computed(() => tab.value === 'queued' && !!api?.setTrack)
function again(row: Ny27Order) {
  const state = tracks.get(row.id)?.state
  return state === 'found' ? copy.value.loadOne : state === 'missing' || state === 'error' ? copy.value.retryOne : ''
}
const tabs = computed(() => MODES.map(id => ({
  id,
  label: copy.value[id] + ' ' + grouped.value[id].length,
  panelId: 'ny27-orders-list',
})))
const group = computed(() => grouped.value[tab.value])
const visible = computed(() => group.value.slice(0, limit.value))
// A request that just came from the site: glide to it and let it glow briefly.
watch([arrivedOrders, visible, tab], async () => {
  if (!arrivedOrders.value.size || tab.value !== 'queued') return
  await nextTick()
  const shown = [...arrivedOrders.value].flatMap(id => {
    const row = listPanel.value?.querySelector<HTMLElement>('[data-order-id="' + CSS.escape(id) + '"]')
    return row ? [row] : []
  })
  if (!shown.length) return
  shown[0]!.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  for (const row of shown) {
    row.classList.remove('is-arrived')
    void row.offsetWidth // starts the glow again
    row.classList.add('is-arrived')
    window.setTimeout(() => row.classList.remove('is-arrived'), 2200)
  }
  const done = new Set(shown.map(row => row.dataset.orderId))
  arrivedOrders.value = new Set([...arrivedOrders.value].filter(id => !done.has(id)))
}, { flush: 'post' })
const duplicates = computed(() => ny27DuplicateRequests(grouped.value.queued))
const canChange = computed(() => fresh.value && !reading.value && !pending.value)
const canUndo = computed(() => {
  const result = action.value
  return result?.type === 'done' && result.order.status === 'canceled' &&
    grouped.value.canceled.some(row => row.id === result.order.id && row.revision === result.order.revision)
})
const shortTime = computed(() => new Intl.DateTimeFormat(language.value, { hour: '2-digit', minute: '2-digit' }))
const requestTime = computed(() => new Intl.DateTimeFormat(language.value, {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
}))

function selectTab(id: string) {
  if (!MODES.includes(id as Ny27OrderStatus) || id === tab.value) return
  tab.value = id as Ny27OrderStatus
  limit.value = PAGE_SIZE
}

function iso(value: number) {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

function errorText(code: Ny27OrderCode) {
  return copy.value.errors[code] ?? copy.value.errors['protocol-error']
}

function isPending(row: Ny27Order, status: Ny27OrderStatus | 'deleted') {
  return pending.value?.id === row.id && pending.value.status === status
}

function find(row: Ny27Order) {
  emit('find', orderQuery(row), tab.value === 'queued' ? row : undefined)
}

async function move(row: Ny27Order, status: Ny27OrderStatus, event: MouseEvent) {
  const before = tab.value
  const origin = event.currentTarget
  const previousFocus = document.activeElement
  const wantsFocus = previousFocus === origin || previousFocus === document.body
  const nextId = nextNy27OrderId(group.value, row.id)
  if (!await setStatus(row, status) || tab.value !== before || !wantsFocus) return
  if (document.activeElement !== document.body && document.activeElement !== previousFocus) return

  const index = group.value.findIndex(item => item.id === nextId)
  if (index >= limit.value) limit.value = index + 1
  await nextTick()
  if (document.activeElement !== document.body && document.activeElement !== previousFocus) return
  const next = nextId
    ? listPanel.value?.querySelector<HTMLElement>('[data-order-id="' + CSS.escape(nextId) + '"]')
    : undefined
  ;(next ?? listPanel.value)?.focus()
}

// Two clicks: the first arms the button for a few seconds, the second deletes.
function askDelete(row: Ny27Order) {
  window.clearTimeout(confirmTimer)
  if (confirming.value !== row.id) {
    confirming.value = row.id
    confirmTimer = window.setTimeout(() => { confirming.value = undefined }, 4000)
    return
  }
  confirming.value = undefined
  void remove(row)
}

function cancelDelete(row: Ny27Order) {
  if (confirming.value === row.id) confirming.value = undefined
}

function undo(event: MouseEvent) {
  const result = action.value
  if (!canUndo.value || result?.type !== 'done') return
  void move(result.order, 'queued', event)
}
</script>
