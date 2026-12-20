import { ref, watch } from 'vue'

// Engine OS lane: 'simple' draws Engine's saved coarse overview only;
// 'detail' downloads the deck's track into memory, decodes it on the PC and
// keeps only the finished wave (last 4 tracks, never the mp3, never on disk).
// 'numark' has the console compute the same wave and fetches only the result.
export type LaneWaveMode = 'simple' | 'detail' | 'numark'
const KEY = 'ozldmx.laneWave'

function load(): LaneWaveMode {
  try {
    const saved = localStorage.getItem(KEY)
    return saved === 'simple' || saved === 'numark' ? saved : 'detail'
  } catch { return 'detail' }
}

export const laneWaveMode = ref<LaneWaveMode>(load())
watch(laneWaveMode, mode => { try { localStorage.setItem(KEY, mode) } catch { /* storage unavailable */ } })
