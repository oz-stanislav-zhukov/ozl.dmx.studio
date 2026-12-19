<template>
  <UIModal id="music-results" :open="true" size="lg" :title="copy.hint" :close-label="copy.close" @update:open="$emit('close')">
    <div class="versions">
      <form @submit.prevent="run">
        <UIInput v-model="text" :maxlength="256" :aria-label="copy.placeholder" :placeholder="copy.placeholder" autocomplete="off" />
        <UIButton type="submit" variant="primary" :disabled="!text.trim()">{{ copy.search }}</UIButton>
      </form>
      <nav>
        <button v-for="s in filters" :key="s" :aria-pressed="filter === s" @click="filter = s">
          {{ copy[s] }} <small>{{ s === 'all' ? rows.length : data[s]?.rows?.length ?? '…' }}</small>
        </button>
      </nav>
      <div class="versions__list">
        <div v-for="hit in shown" :key="key(hit)" class="version">
          <span class="source" :class="hit.source">{{ hit.source === 'engine' ? hit.service : copy[hit.source] }}</span>
          <div class="track"><strong>{{ hit.title }}</strong><span>{{ hit.artist }}</span></div>
          <time>{{ hit.time }}</time>
          <button v-if="hit.source === 'engine'" class="send" :class="jobs.get(key(hit))?.state"
            v-tippy="label(hit)" :aria-label="label(hit)" @click="send(hit)">
            <UIIcon v-if="!jobs.has(key(hit))" name="send" :size="15"/>
            <template v-else>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="10" opacity=".25"/>
                <circle cx="12" cy="12" r="10" pathLength="100" :stroke-dasharray="progress(hit) + ' 100'"/>
              </svg>
              <UIIcon v-if="symbol(hit)" :name="symbol(hit)" :size="14"/>
            </template>
          </button>
          <button v-else v-tippy="copy.open + ' · ' + copy.webOnly" :aria-label="copy.open" @click="open(hit)">
            <UIIcon name="box-arrow-up-right" :size="14"/>
          </button>
        </div>
        <div v-if="!shown.length && !loading" class="empty">{{ copy.empty }}</div>
      </div>
      <footer aria-live="polite">
        <template v-for="s in sources" :key="s">
          <div v-if="(filter === 'all' || s === filter) && (!data[s] || data[s]?.error)">
            <span>{{ copy[s] }} · {{ message(data[s]?.error) }}</span>
            <button v-if="data[s]" @click="search(s)">{{ copy.retry }}</button>
            <button v-if="data[s]" @click="login(s)">{{ copy.signIn }}</button>
          </div>
        </template>
      </footer>
    </div>
  </UIModal>
  <MusicWindow v-if="auth" :initial="auth" @close="signedIn" />
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import UIIcon from '../../shared/ui/UIIcon.vue'
import UIInput from '../../shared/ui/UIInput.vue'
import UIButton from '../../shared/ui/UIButton.vue'
import UIModal from '../../shared/ui/UIModal.vue'
import MusicWindow from './MusicWindow.vue'
import { music, useMusicCopy, type Player, type Source, type Hit, type Results } from './music'
import { jobs, key, send } from './musicJobs'
const props = defineProps<{initial:Player; query:string}>()
defineEmits<{close:[]}>()
const copy = useMusicCopy()
const text = ref(props.query)
const auth = ref<Player>()
const sources:Source[] = ['engine',props.initial,props.initial==='vk'?'tidal':'vk']
const filters = ['all',...sources] as const
const filter = ref<Source|'all'>('all')
const data = ref<Partial<Record<Source,Results>>>({})
const rows = computed(()=>sources.flatMap(s=>data.value[s]?.rows || []).sort((a,b)=>b.score-a.score))
const shown = computed(()=>rows.value.filter(r=>filter.value==='all'||r.source===filter.value))
const loading = computed(()=>sources.some(s=>(filter.value==='all'||filter.value===s)&&!data.value[s]))
let query = ''
let seq = 0
function run() {
  if (!text.value.trim()) return
  query = text.value.trim()
  seq++
  for (const s of sources) void search(s)
}
async function search(s:Source) {
  const version = seq
  delete data.value[s]
  const result = await music?.action('search',s,query).catch(()=>null)
  if (version === seq) data.value[s] = result || {error:'failed'}
}
function login(s:Source) {
  if (s==='engine') void music?.action('console').catch(()=>data.value.engine={error:'failed'})
  else auth.value=s
}
function signedIn() {
  if(auth.value) void search(auth.value)
  auth.value=undefined
}
function open(hit:Hit) {
  if (hit.source==='engine') return
  if (hit.link) void music?.action('track',hit.source,hit.link)
  else void music?.action('browser',hit.source,(hit.artist+' '+hit.title).slice(0,256))
}
function message(e?:string) {
  if (!e) return copy.value.busy
  if (e==='empty') return copy.value.noData
  if (e==='login'||e==='partial') return copy.value[e]
  return e.startsWith('HTTP') ? e : copy.value.failed
}
function label(hit:Hit) {
  const job = jobs.get(key(hit))
  if (!job) return copy.value.send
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
onMounted(run)
onBeforeUnmount(()=>{seq++; for(const s of sources) void music?.action('cancel',s)})
</script>
<style scoped lang="scss">
.versions {
  font-size:12px;
  form,nav,footer div,.version,button { display:flex; align-items:center; gap:8px; }
  form .ui-input-field, footer span { flex:1; }
  nav { margin-top:10px; gap:3px; border-bottom:1px solid var(--color-border-subtle); }
  button { background:none; border:0; font:inherit; color:var(--color-text-secondary); padding:6px 8px; cursor:pointer; border-radius:5px; }
  button:hover,.version:hover { background:var(--color-block); color:var(--color-text-strong); }
  nav button { padding:8px 10px; border-radius:0; border-bottom:2px solid transparent; }
  [aria-pressed=true] { border-color:var(--color-accent); color:var(--color-text-strong); }
  small,time,.track span,footer,.empty { color:var(--color-text-secondary); font-variant-numeric:tabular-nums; }
  &__list { max-height:48vh; min-height:96px; overflow:auto; }
  .empty { text-align:center; padding:34px; }
  .version { gap:12px; padding:6px; border-bottom:1px solid var(--color-border-subtle); }
  .source { width:82px; font-size:11px; font-weight:600; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; }
  .engine { color:var(--color-accent); }
  .vk { color:#519cff; }
  .track { flex:1; min-width:0; display:grid; gap:2px; }
  .track > * { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .version button { width:32px; height:32px; justify-content:center; position:relative; }
  .send { color:var(--color-accent); }
  .queued,.downloading { color:#479aff; }
  .analyzing,.importing,.saved { color:#efb73e; }
  .error,.unknown { color:#fa545c; }
  .done { color:#14cb7b; }
  .send svg { position:absolute; width:24px; stroke:currentColor; fill:none; stroke-width:2; transform:rotate(-90deg); }
  footer div { min-height:26px; font-size:11px; }
  footer button { color:var(--color-text-strong); }
}
</style>
