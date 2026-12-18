import { ref, watch } from 'vue'

// Engine OS lane: 'simple' draws Engine's saved coarse overview only;
// 'detail' downloads the deck's track into memory, decodes it on the PC and
// keeps only the finished wave (last 4 tracks, never the mp3, never on disk).
export type LaneWaveMode = 'simple' | 'detail'
const KEY = 'ozldmx.laneWave'

function load(): LaneWaveMode {
  try { return localStorage.getItem(KEY) === 'simple' ? 'simple' : 'detail' } catch { return 'detail' }
}

export const laneWaveMode = ref<LaneWaveMode>(load())
watch(laneWaveMode, mode => { try { localStorage.setItem(KEY, mode) } catch { /* storage unavailable */ } })
