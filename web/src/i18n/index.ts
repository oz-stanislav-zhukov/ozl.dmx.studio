import { createI18n } from 'vue-i18n'
import ru from './ru'
import en from './en'
import { workbenchEn, workbenchRu } from './workbench'
import { guideEn, guideRu } from './guide'
import { dismissalEn, dismissalRu } from './dismissal'
import type { LangId } from '../stores/appearance'

let initial: LangId = 'ru'
try {
  const raw = localStorage.getItem('ozldmx.appearance')
  if (raw) initial = (JSON.parse(raw) as { lang?: LangId }).lang === 'en' ? 'en' : 'ru'
} catch {
  initial = 'ru'
}

export const i18n = createI18n({
  legacy: false,
  locale: initial,
  fallbackLocale: 'en',
  messages: {
    ru: { ...ru, workbench: workbenchRu, guide: guideRu, dismissal: dismissalRu },
    en: { ...en, workbench: workbenchEn, guide: guideEn, dismissal: dismissalEn },
  },
})