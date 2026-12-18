<template>
  <section class="section ny27-requests" :aria-label="copy.title" data-ny27-requests>
    <header class="section__header">
      <h2><UIIcon name="music-note-list" :size="15" />{{ copy.title }}</h2>
      <span class="ny27-requests__local"><UIIcon name="shield-lock" :size="13" />{{ playlistName }}</span>
    </header>
    <div class="section__body">
      <div class="ny27-requests__source">
        <div class="ny27-requests__source-info">
          <p>{{ copy.privacy }}</p>
          <p v-if="sourceError" role="alert" class="ny27-requests__error">{{ copy.srcError }}</p>
          <p v-if="library && library.tracks.length" class="ny27-requests__source-line">
            <UIIcon name="folder" :size="13" />
            <span class="is-selectable">{{ library.folder }}</span>
            <span class="ny27-requests__muted">{{ copy.ready }} <strong>{{ library.tracks.length }}</strong></span>
          </p>
          <p v-if="queue.length" class="ny27-requests__muted">{{ copy.lockedSource }}</p>
          <p v-if="library?.unreadable || library?.rejected" class="ny27-requests__muted">
            <span v-if="library.unreadable">{{ copy.skipped }} {{ library.unreadable }}.</span>
            <span v-if="library.rejected"> {{ copy.scope }} {{ library.rejected }}.</span>
          </p>
          <p v-if="library?.limited" class="ny27-requests__muted">{{ copy.limited }}</p>
        </div>
        <UIButton :disabled="busy || !!queue.length" data-choose @click="fileInput?.click()">
          <UIIcon name="folder2-open" :size="13" />{{ library ? copy.replace : copy.pick }}
        </UIButton>
        <input ref="fileInput" type="file" webkitdirectory hidden @change="chooseFolder" />
      </div>
      <Ny27PasteRequest />
      <p v-if="prefilled" class="ny27-requests__feedback" role="status" data-request-prefilled>{{ copy.prefilled }}</p>
      <form class="ny27-requests__search" @submit.prevent="search">
        <label class="ui-input-field ny27-requests__field">
          <span>{{ copy.song }}</span>
          <input v-model="query.title" class="ui-input" data-query-title type="text" maxlength="120" autocomplete="off" />
        </label>
        <label class="ui-input-field ny27-requests__field">
          <span>{{ copy.artist }}</span>
          <input v-model="query.artist" class="ui-input" data-query-artist type="text" maxlength="120" autocomplete="off" />
        </label>
        <label class="ui-input-field ny27-requests__field">
          <span>{{ copy.version }} <small>({{ copy.optional }})</small></span>
          <input v-model="query.version" class="ui-input" data-query-version type="text" maxlength="120" autocomplete="off" />
        </label>
        <UIButton type="submit" variant="primary" :disabled="!canSearch" data-search>
          <UIIcon name="search" :size="13" />{{ copy.search }}
        </UIButton>
      </form>
      <div class="ny27-requests__work">
        <section aria-labelledby="ny27-match-heading" class="ny27-requests__matches" :aria-busy="busy">
          <h3 id="ny27-match-heading">{{ copy.resultTitle }}
            <span v-if="searched" class="ny27-requests__count" aria-live="polite">{{ results.length }}</span>
          </h3>
          <template v-if="busy">
            <p class="ny27-requests__muted">{{ copy.scan }} {{ progress.done }} / {{ progress.total }}</p>
            <progress class="ny27-requests__progress" :aria-label="copy.scan" :max="progress.total || 1" :value="progress.done" />
            <div class="ny27-requests__skeleton" aria-hidden="true"><i /><i /><i /></div>
          </template>
          <p v-else-if="!library?.tracks.length" data-unavailable class="ny27-requests__empty" role="status">
            {{ library ? copy.srcNoAudio : copy.srcEmpty }}
          </p>
          <p v-else-if="!searched" class="ny27-requests__empty">{{ copy.awaiting }}</p>
          <p v-else-if="!results.length" data-no-match class="ny27-requests__empty" role="status">{{ copy.noMatch }}</p>
          <ul v-else class="ny27-requests__rows">
            <li v-for="{ track, exact } in results" :key="track.id" class="ny27-requests__row" :data-match="exact ? 'exact' : 'similar'">
              <div class="ny27-requests__track">
                <strong class="is-selectable" :title="track.title">{{ track.title }}</strong>
                <span class="is-selectable ny27-requests__muted">{{ track.artist || copy.artistUnknown }} · {{ track.version || copy.versionUnknown }}</span>
                <small class="is-selectable ny27-requests__muted" :title="track.filename">{{ track.filename }}</small>
                <small class="ny27-requests__muted">
                  <span v-if="exact" class="ny27-requests__badge">{{ copy.exact }}</span>
                  <span v-else>{{ copy.related }}</span> · {{ track.titleSource === 'tags' ? copy.tags : copy.filename }}
                </small>
              </div>
              <UIButton variant="quiet" data-add :busy="adding === track.id" :disabled="!!adding || queuedIds.has(track.id) || queueFull"
                :aria-label="(queuedIds.has(track.id) ? copy.staged : copy.add) + ': ' + track.title + ' ' + track.version"
                @click="addTrack(track)">
                <UIIcon :name="queuedIds.has(track.id) ? 'check' : 'plus'" :size="13" />
                {{ queuedIds.has(track.id) ? copy.staged : copy.add }}
              </UIButton>
            </li>
          </ul>
        </section>

        <section class="ny27-requests__playlist" aria-labelledby="ny27-playlist-heading">
          <div class="ny27-requests__playlist-bar">
            <h3 id="ny27-playlist-heading">{{ playlistName }} <span class="ny27-requests__count">{{ queue.length }}</span></h3>
            <UIButton :disabled="!queue.length || !!adding" :busy="exporting" data-export @click="exportList">
              <UIIcon name="download" :size="13" />{{ copy.download }}
            </UIButton>
          </div>
          <p v-if="!queue.length" class="ny27-requests__empty">{{ copy.listEmpty }}</p>
          <ol v-else class="ny27-requests__rows ny27-requests__queue" data-staged>
            <li v-for="track in queue" :key="track.id" class="ny27-requests__row">
              <div class="ny27-requests__track">
                <strong class="is-selectable">{{ track.title }}</strong>
                <span class="is-selectable ny27-requests__muted">{{ track.artist || copy.artistUnknown }}{{ track.version ? ' · ' + track.version : '' }}</span>
                <small class="is-selectable ny27-requests__muted" :title="track.relativePath">{{ track.relativePath }}</small>
              </div>
              <UIButton variant="quiet" :disabled="exporting" :aria-label="copy.remove + ': ' + track.title + ' ' + track.version"
                :title="copy.remove" data-remove @click="removeTrack(track.id)"><UIIcon name="x-lg" :size="13" /></UIButton>
            </li>
          </ol>
          <p v-if="queueFull" class="ny27-requests__muted">{{ copy.limitQueue }}</p>
          <p v-if="actionError" role="alert" class="ny27-requests__error">{{ copy[actionError] }}</p>
          <p v-if="actionNote" role="status" class="ny27-requests__feedback">{{ copy[actionNote] }}</p>
          <p class="ny27-requests__muted">{{ copy.exportNote }}</p>
          <details class="ny27-requests__handoff">
            <summary>{{ copy.transfer }}</summary>
            <p>{{ copy.steps }}</p>
            <p class="ny27-requests__muted">{{ copy.notDirect }}</p>
          </details>
          <Ny27EngineHandoff :queue="queue" />
        </section>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import Ny27EngineHandoff from './Ny27EngineHandoff.vue'
import Ny27PasteRequest from './Ny27PasteRequest.vue'
import {
  MAX_PLAYLIST_ITEMS, NY27_PLAYLIST_FILE, NY27_PLAYLIST_NAME, canReadTrack, indexLocalTracks,
  makeNy27Playlist, normalizeTrackText, searchLocalTracks,
  type LocalTrack,
} from './ny27LocalLibrary'
import { ny27RequestsCopy } from './ny27RequestsCopy'
import { ny27RequestDraft } from './ny27RequestsDraft'
import './Ny27RequestsWorkbench.scss'

const { locale } = useI18n()
const copy = computed(() => ny27RequestsCopy(locale.value))
const playlistName = NY27_PLAYLIST_NAME
const fileInput = ref<HTMLInputElement | null>(null)
const { library, query, queue, results, searched, prefilled } = ny27RequestDraft
const progress = reactive({ done: 0, total: 0 })
const pending = ref(false)
const sourceError = ref(false)
const adding = ref<string | null>(null)
const exporting = ref(false)
const actionError = ref<null | 'fileGone' | 'exportFailed'>(null)
const actionNote = ref<null | 'added' | 'removed' | 'saved'>(null)
const busy = computed(() => pending.value)
const queuedIds = computed(() => new Set(queue.value.map(track => track.id)))
const queueFull = computed(() => queue.value.length >= MAX_PLAYLIST_ITEMS)
const canSearch = computed(() => !busy.value && !!library.value?.tracks.length &&
  !!(normalizeTrackText(query.title) || normalizeTrackText(query.artist)))
let scan: AbortController | undefined
let mounted = true

function clearResults() {
  results.value = []
  searched.value = false
}
watch(query, clearResults)
onUnmounted(() => { mounted = false; scan?.abort() })

async function chooseFolder(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (pending.value || queue.value.length) return
  clearResults()
  actionNote.value = null
  actionError.value = null
  sourceError.value = false
  library.value = null
  progress.done = progress.total = 0
  const controller = scan = new AbortController()
  pending.value = true
  try {
    const index = await indexLocalTracks(files, { signal: controller.signal, onProgress(done, total) {
      progress.done = done
      progress.total = total
    } })
    if (!controller.signal.aborted) library.value = index
  } catch {
    if (!controller.signal.aborted) sourceError.value = true
  } finally {
    if (scan === controller) { pending.value = false; scan = undefined }
  }
}

function search() {
  if (!canSearch.value || !library.value) return
  results.value = searchLocalTracks(library.value.tracks, query)
  searched.value = true
  prefilled.value = false
  actionError.value = null
}

async function addTrack(track: LocalTrack) {
  if (adding.value !== null || exporting.value || queuedIds.value.has(track.id) || queueFull.value) return
  adding.value = track.id
  actionError.value = null
  actionNote.value = null
  try {
    if (!await canReadTrack(track)) { actionError.value = 'fileGone'; return }
    if (!mounted) return
    queue.value = [...queue.value, track]
    actionNote.value = 'added'
  } finally { adding.value = null }
}

function removeTrack(id: string) {
  if (exporting.value) return
  queue.value = queue.value.filter(track => track.id !== id)
  actionError.value = null
  actionNote.value = 'removed'
}

async function exportList() {
  if (!queue.value.length || exporting.value || adding.value !== null) return
  exporting.value = true
  actionError.value = null
  actionNote.value = null
  try {
    // Reopen only a short header from each explicitly staged browser File.
    for (let i = 0; i < queue.value.length; i += 8) {
      const ready = await Promise.all(queue.value.slice(i, i + 8).map(canReadTrack))
      if (!ready.every(Boolean)) { actionError.value = 'fileGone'; return }
    }
    if (!mounted) return
    const blob = new Blob([makeNy27Playlist(queue.value)], { type: 'audio/x-mpegurl;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    try {
      const link = document.createElement('a')
      link.href = url
      link.download = NY27_PLAYLIST_FILE
      document.body.appendChild(link)
      try { link.click() } finally { link.remove() }
      actionNote.value = 'saved'
    } finally { window.setTimeout(() => URL.revokeObjectURL(url), 5000) }
  } catch { actionError.value = 'exportFailed' }
  finally { exporting.value = false }
}
</script>
