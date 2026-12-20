<template>
  <UIModal id="music-results" :open="true" size="lg" :title="copy.hint" :close-label="copy.close" @update:open="$emit('close')">
    <div class="versions">
      <form class="versions__search" @submit.prevent="run">
        <UIIcon name="search" :size="14" class="versions__glyph" />
        <UIInput v-model="text" :maxlength="256" :aria-label="copy.placeholder" :placeholder="copy.placeholder" autocomplete="off" />
        <UIButton type="submit" variant="primary" :disabled="!text.trim()">{{ copy.search }}</UIButton>
      </form>
      <nav v-if="filters.length > 2" class="versions__filters">
        <button v-for="s in filters" :key="s" :aria-pressed="filter === s" @click="filter = s">
          {{ copy[s] }} <small>{{ s === 'all' ? rows.length : data[s]?.rows?.length ?? '…' }}</small>
        </button>
      </nav>
      <div class="versions__progress" :class="{ on: loading }" aria-hidden="true" />
      <TransitionGroup tag="div" name="version" class="versions__list" :aria-busy="loading">
        <div v-for="(hit, i) in shown" :key="key(hit)" class="version" :style="{ '--i': Math.min(i, 10) }">
          <span class="source" :class="hit.source">{{ hit.source === 'engine' ? hit.service : copy[hit.source] }}</span>
          <div class="track"><strong>{{ hit.title }}</strong><span>{{ hit.artist }}</span>
            <small v-if="hit.source === 'library'" class="sending" :class="hit.analyzed ? 'done' : 'saved'">{{ hit.analyzed ? copy.onNumark : copy.onNumarkRaw }}</small>
            <small v-else-if="jobs.has(key(hit))" class="sending" :class="jobs.get(key(hit))?.state" role="status">{{ label(hit) }}</small>
            <small v-else-if="hit.source === 'vk' && hit.unavailable">{{ copy.stream }}</small>
          </div>
          <time>{{ hit.time }}</time>
          <span v-if="hit.source === 'library'" class="here" :class="hit.analyzed ? 'done' : 'saved'"><UIIcon :name="hit.analyzed ? 'check-circle' : 'hourglass-split'" :size="18" /></span>
          <button v-else-if="hit.ticket && !hit.unavailable" class="send" :class="jobs.get(key(hit))?.state"
            v-tippy="{ content: label(hit), theme: 'ozl' }" :aria-label="label(hit)"
            @click="transfer(hit)">
            <UIIcon v-if="!jobs.has(key(hit))" name="send" :size="16"/>
            <template v-else>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="10" opacity=".25"/>
                <circle cx="12" cy="12" r="10" pathLength="100" :stroke-dasharray="progress(hit) + ' 100'"/>
              </svg>
              <UIIcon v-if="symbol(hit)" :name="symbol(hit)" :size="14"/>
            </template>
          </button>
          <button v-if="hit.source !== 'library' && hit.source !== 'engine'" v-tippy="{ content: hit.source === 'apple' ? copy.appleOpen : copy.open, theme: 'ozl' }" :aria-label="hit.source === 'apple' ? copy.appleOpen : copy.open" @click="open(hit)">
            <UIIcon name="box-arrow-up-right" :size="14"/>
          </button>
        </div>
        <div v-if="!shown.length && loading" key="busy" class="versions__wait" role="status">
          <span class="versions__busy">{{ copy.busy }}</span>
          <div v-for="n in 4" :key="n" class="version version--ghost" aria-hidden="true">
            <i /><span><i /><i /></span><i />
          </div>
        </div>
        <div v-else-if="!shown.length" key="empty" class="empty">
          <UIIcon :name="available.length ? 'music-note-beamed' : 'plug'" :size="24" />
          <span>{{ available.length ? copy.empty : copy.connect }}</span>
          <UIButton @click="run">{{ copy.retry }}</UIButton>
        </div>
      </TransitionGroup>
      <footer v-if="drives.length && shown.some(r=>r.source==='vk' || r.source==='tidal') || warning" aria-live="polite">
        <div v-if="drives.length">
          <UIIcon name="device-ssd" :size="14"/>
          <span>{{ copy.drive }}</span>
          <UISelect v-model="drive" :aria-label="copy.drive"
            :options="driveOptions" @update:model-value="warning='';rememberDrive(drive)" />
        </div>
        <div v-if="warning"><span>{{ warning }}</span>
          <button v-if="!drives.length" @click="login">{{ copy.signIn }}</button>
          <button v-if="!drives.length" @click="refreshDrives">{{ copy.retry }}</button>
        </div>
      </footer>
    </div>
  </UIModal>
  <MusicWindow v-if="opened" initial="apple" :track="opened.link" :title="opened.artist + ' · ' + opened.title" @close="opened = undefined" />
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UISelect from '../../shared/ui/UISelect.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIModal from '../../shared/ui/UIModal.vue'
import { music, players, useMusicCopy, type Player, type Source, type Hit, type Results } from './music'
import MusicWindow from './MusicWindow.vue'
import { jobs, key, send } from './musicJobs'
import { cached, keep } from './musicCache'
import { pickDrive, rememberDrive, searchOpen, work } from './orderTracks'
import type { Ny27Order } from './ny27OrdersApi'
const props = defineProps<{initial:Player; query:string; order?:Ny27Order}>()
defineEmits<{close:[]}>()
const copy = useMusicCopy()
const text = ref(props.query)
const drives=ref<string[]>([])
const drive=ref('')
const driveOptions=computed(()=>[
  ...(!drive.value ? [{value:'',label:copy.value.chooseDrive,disabled:true}] : []),
  ...drives.value.map(name=>({label:name,value:name}))
])
const warning=ref('')
async function refreshDrives(){
  const result=await music?.action('drives').catch(()=>[]) || []
  drives.value=result
  if(!result.includes(drive.value)) drive.value=pickDrive(result)
  if(result.length) warning.value=''
}
async function transfer(hit:Hit){
  if ((hit.source === 'vk' || hit.source === 'tidal') && jobs.get(key(hit))?.state !== 'unknown' && !drive.value) {
    await refreshDrives()
    if(!drive.value) { warning.value=drives.value.length?copy.value.chooseDrive:copy.value.noDrive; return }
  }
  warning.value=''
  // A request's track is first claimed, so that two DJs never load it twice.
  if (props.order && !jobs.has(key(hit))) {
    if (await work(props.order, { force: true, load: true, hit, drive: drive.value }) === 'taken') warning.value = copy.value.taken
    return
  }
  send(hit,drive.value)
}
function login() {
  void music?.action('console').catch(()=>warning.value=copy.value.failed)
}
const sources:Source[] = ['library','engine',props.initial,...players.filter(id=>id!==props.initial)]
const available = computed(()=>sources.filter(s=>data.value[s]?.rows))
const filters = computed(()=>['all' as const,...available.value])
const filter = ref<Source|'all'>('all')
const data = ref<Partial<Record<Source,Results>>>({})
const rows = computed(()=>sources.flatMap(s=>data.value[s]?.rows || []).sort((a,b)=>b.score-a.score))
const shown = computed(()=>rows.value.filter(r=>filter.value==='all'||r.source===filter.value))
const loading = computed(()=>sources.some(s=>(filter.value==='all'||filter.value===s)&&!data.value[s]))
let query = ''
let seq = 0
// The same text again is a wish for fresh results, anything else may be known already.
function run() {
  const next = text.value.trim()
  if (!next) return
  const fresh = next === query
  query = next
  seq++
  filter.value='all'
  void refreshDrives()
  data.value = {}
  void find(fresh)
}
// The player's own library answers first, the services only after it.
async function find(fresh:boolean) {
  const version = seq
  const reply = await music?.action('library',undefined,[query]).catch(()=>null)
  if (version !== seq) return
  data.value.library = reply?.ok ? {rows:reply.results[0]} : {error:'failed'}
  for (const s of sources) if (s !== 'library') void search(s, fresh)
}
async function search(s:Source, fresh:boolean) {
  const version = seq, asked = query
  const known = fresh ? undefined : cached(s, asked)
  if (known) {
    void music?.action('cancel',s)
    data.value[s] = known
    return
  }
  delete data.value[s]
  const result = await music?.action('search',s,query).catch(()=>null)
  if (result) keep(s, asked, result)
  if (version === seq) data.value[s] = result || {error:'failed'}
}
const opened = ref<Hit>()
function open(hit:Hit) {
  if (hit.source === 'apple') { opened.value = hit; return }
  if (hit.source !== 'vk' && hit.source !== 'tidal') return
  if (hit.link) void music?.action('track',hit.source,hit.link)
  else void music?.action('browser',hit.source,(hit.artist+' '+hit.title).slice(0,256))
}
function label(hit:Hit) {
  const job = jobs.get(key(hit))
  if (!job) return copy.value.send
  if(job.reason==='analysisFailed') return copy.value.analysisFailed
  if(job.reason==='login') return copy.value.connect
  if(job.reason==='playlist'||job.reason==='host') return copy.value.stream+' · '+copy.value.retry
  if(job.reason && ['backup','ffmpeg','protected','incomplete','stream','ambiguous','size','format','expired','drive'].includes(job.reason))
    return copy.value[job.reason as keyof typeof copy.value]+' · '+copy.value.retry
  const status = copy.value[job.state as keyof typeof copy.value] || copy.value.unknown
  return status + (job.progress>0 && job.progress<1 ? ' · '+Math.round(job.progress*100)+'%' : '')
}
function progress(hit:Hit) {
  const job=jobs.get(key(hit))!
  return ['done','error','saved','unknown'].includes(job.state)?100:job.progress*100
}
function symbol(hit:Hit) {
  switch(jobs.get(key(hit))?.state) {
    case 'error':return 'x'
    case 'unknown':return 'arrow-clockwise'
    case 'done':return 'check-lg'
    case 'saved':return 'exclamation'
    default:return ''
  }
}
onMounted(()=>{searchOpen.value=true; run()})
onBeforeUnmount(()=>{searchOpen.value=false; seq++; for(const s of sources) if(s!=='library') void music?.action('cancel',s)})
</script>
<style scoped lang="scss" src="./MusicResults.scss"></style>
