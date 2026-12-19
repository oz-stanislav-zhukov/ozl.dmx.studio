<template>
  <section class="account-activity">
    <h4 class="settings-workbench__subheading">{{ copy.title }}</h4>
    <AccountPublic />
    <p v-if="wrong && !stats" class="account__note" role="status">{{ wrong }}</p>
    <div v-else-if="!stats" class="account-activity__wait" aria-busy="true" />
    <template v-else-if="!stats.plays">
      <p class="account__note" role="status">{{ account?.profile?.record === false ? copy.off : copy.empty }}</p>
      <ActivityGraph :stats="stats" />
    </template>
    <template v-else>
      <dl class="account-activity__tiles">
        <div v-for="tile in tiles" :key="tile.label"><dd>{{ tile.value }}</dd><dt>{{ tile.label }}<small v-if="tile.note">{{ tile.note }}</small></dt></div>
      </dl>
      <ActivityGraph :stats="stats" />
      <div class="account-activity__tops">
        <ActivityTop :title="copy.songs" :rows="stats.top.songs" />
        <ActivityTop :title="copy.artists" :rows="stats.top.artists" />
      </div>
      <details class="account-activity__recent" open>
        <summary><UIIcon name="chevron" :size="11" />{{ copy.recent }}</summary>
        <ul>
          <li v-for="play in plays.slice(0, shown)" :key="play.id">
            <span class="activity-top__name">{{ play.title }}<small v-if="play.artist">{{ play.artist }}</small></span>
            <span v-if="play.live" class="account-activity__live">{{ copy.live }}</span>
            <span v-else class="account__note">{{ stamp(play.started, locale) }}</span>
            <span class="account__note">{{ clock(play.ms) }}</span>
          </li>
        </ul>
        <UIButton v-if="next || shown < plays.length" variant="quiet" :busy="more" @click="older">{{ copy.older }}</UIButton>
      </details>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import UIButton from '../../shared/ui/UIButton.vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import { errorText, fill, stamp, useAccountStrings } from '../../i18n/account'
import { useActivityStrings } from '../../i18n/activity'
import { account, accountCall } from '../../services/account/api'
import { duration, inDays, type Play, type Stats } from '../../services/account/activity'
import AccountPublic from './AccountPublic.vue'
import ActivityGraph from './ActivityGraph.vue'
import ActivityTop from './ActivityTop.vue'

const copy = useActivityStrings(), words = useAccountStrings()
const { locale } = useI18n()
const stats = shallowRef<Stats>(), head = shallowRef<Play[]>([]), tail = shallowRef<Play[]>([])
const next = ref<string | null>(null), wrong = ref(''), more = ref(false), shown = ref(8)
let timer: number | undefined, alive = true

const tiles = computed(() => stats.value ? [
  { label: copy.value.time, value: duration(stats.value.ms, locale.value) },
  { label: copy.value.plays, value: stats.value.plays.toLocaleString(locale.value) },
  { label: copy.value.sets, value: stats.value.sets.toLocaleString(locale.value) },
  { label: copy.value.longest, value: duration(stats.value.longest, locale.value) },
  { label: copy.value.streak, value: String(stats.value.streak), note: fill(copy.value.best, { value: inDays(stats.value.best, locale.value) }) },
] : [])
// New plays push older ones down; a row must not show twice.
const plays = computed(() => [...new Map([...tail.value, ...head.value].map(play => [play.id, play])).values()].sort((a, b) => b.started - a.started || b.id - a.id))
const clock = (ms: number) => Math.floor(ms / 60_000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')

async function refresh() {
  try {
    const reply = await accountCall('activity', {})
    stats.value = reply.stats
    if (!tail.value.length) next.value = reply.next
    else if (reply.plays.length) tail.value = [...head.value, ...tail.value]
    head.value = reply.plays
    wrong.value = ''
  } catch (error) { wrong.value = errorText(words.value, error) }
}
async function older() {
  shown.value += 30
  if (!next.value || more.value || plays.value.length >= shown.value) return
  more.value = true
  try {
    const reply = await accountCall('plays', { before: next.value })
    tail.value = [...tail.value, ...reply.plays]
    next.value = reply.next
  } catch (error) { wrong.value = errorText(words.value, error) } finally { more.value = false }
}
async function loop() {
  if (!document.hidden) await refresh()
  if (alive) timer = window.setTimeout(loop, 20_000)
}
onMounted(loop)
onBeforeUnmount(() => { alive = false; clearTimeout(timer) })
</script>
