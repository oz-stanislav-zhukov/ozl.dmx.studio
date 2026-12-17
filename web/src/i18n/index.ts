import { createI18n } from 'vue-i18n'
import ru from './ru'
import en from './en'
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
  messages: { ru, en },
})