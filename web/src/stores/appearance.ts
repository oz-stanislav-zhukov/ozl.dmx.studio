import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

export const STUDIO_THEMES = [
  'ny27', 'default', 'light', 'emerald', 'night-blue', 'par8dj',
  'engine-dj', 'mono', 'copper', 'phosphor', 'paper',
] as const
export type ThemeId = typeof STUDIO_THEMES[number]
export type LangId = 'ru' | 'en'

const STORAGE_KEY = 'ozldmx.appearance'

// One-time release migration (0.5.2): existing installs move to the NY27
// default exactly once. Language, effects and sidebar are kept untouched;
// afterwards the user's own theme choice is respected forever.
const MIGRATION_KEY = 'ozldmx.appearance.migrated'
const MIGRATION_MARKER = '0.5.2-ny27'

export interface AppearanceData {
  theme: ThemeId
  lang: LangId
  reduceMotion: boolean
  materialClick: boolean
  sidebar: boolean
  rail: boolean
  statusbar: boolean
  menubar: boolean
}

const DEFAULTS: AppearanceData = {
  theme: 'ny27',
  lang: 'ru',
  reduceMotion: false,
  materialClick: false,
  sidebar: true,
  rail: true,
  statusbar: true,
  menubar: true,
}

function load(): Partial<AppearanceData> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) { localStorage.setItem(MIGRATION_KEY, MIGRATION_MARKER); return {} }
    const parsed = JSON.parse(raw) as Partial<AppearanceData>
    if (typeof parsed !== 'object' || !parsed) return {}

    // Migrate an existing saved appearance to NY27 once per release.
    if (parsed.theme && localStorage.getItem(MIGRATION_KEY) !== MIGRATION_MARKER) {
      parsed.theme = 'ny27'
      try {
        localStorage.setItem(MIGRATION_KEY, MIGRATION_MARKER)
      } catch {
        // Storage unavailable: migration stays pending, applied next load.
      }
    }
    return parsed
  } catch {
    return {}
  }
}

function applyToDocument(data: AppearanceData) {
  const root = document.documentElement
  if (data.theme === 'default') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', data.theme)
  // Own setting only, never OS prefers-reduced-motion.
  root.dataset.uiMotion = data.reduceMotion ? 'reduced' : 'full'
  // Material click is opt-in.
  root.dataset.uiRipple = data.materialClick ? 'on' : 'off'
}

export const useAppearanceStore = defineStore('appearance', () => {
  const saved = load()
  const theme = ref<ThemeId>(saved.theme ?? DEFAULTS.theme)
  const lang = ref<LangId>(saved.lang ?? DEFAULTS.lang)
  const reduceMotion = ref<boolean>(saved.reduceMotion ?? DEFAULTS.reduceMotion)
  const materialClick = ref<boolean>(saved.materialClick ?? DEFAULTS.materialClick)
  const sidebar = ref<boolean>(saved.sidebar ?? DEFAULTS.sidebar)
  const rail = ref<boolean>(saved.rail ?? DEFAULTS.rail)
  const statusbar = ref<boolean>(saved.statusbar ?? DEFAULTS.statusbar)
  const menubar = ref<boolean>(saved.menubar ?? DEFAULTS.menubar)

  function current(): AppearanceData {
    return {
      theme: theme.value,
      lang: lang.value,
      reduceMotion: reduceMotion.value,
      materialClick: materialClick.value,
      sidebar: sidebar.value,
      rail: rail.value,
      statusbar: statusbar.value,
      menubar: menubar.value,
    }
  }

  function persist() {
    try {
      // The top menu bar is session-only: always visible after a reload.
      const { menubar: _menubar, ...rest } = current()
      localStorage.setItem(STORAGE_KEY, JSON.stringify(rest))
    } catch {
      // Storage unavailable; keep session-only settings.
    }
  }

  watch([theme, lang, reduceMotion, materialClick, sidebar, rail, statusbar, menubar], () => {
    applyToDocument(current())
    persist()
  }, { immediate: true, deep: false })

  return { theme, lang, reduceMotion, materialClick, sidebar, rail, statusbar, menubar }
})
