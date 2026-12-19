import { onMounted, watch } from 'vue'
import type { useShowStore } from '../../stores/show'
import { useAccountStrings } from '../../i18n/account'
import { hasAccounts, refreshAccount } from './api'
import { takeArrived } from './transfer'

type Tone = 'success' | 'warn' | 'error'

// Finishes a load after the page restarted: opens the SSH prompt if needed and
// drops the show into the draft when the controller answers.
export function useArrived(show: ReturnType<typeof useShowStore>, toast: (tone: Tone, title: string, detail?: string) => void, open: () => void) {
  const copy = useAccountStrings()
  onMounted(() => {
    if (!hasAccounts) return
    void refreshAccount()
    const note = takeArrived()
    if (!note) return
    const text = copy.value.arrived
    if (note.locked) open()
    toast(note.failed || !note.link ? 'warn' : 'success', text.title,
      [note.locked && text.locked, note.failed && text.keysFailed, !note.link && text.linkFailed].filter(Boolean).join(' ') || undefined)
    if (!note.show) return
    const stop = watch(() => show.connected && !!show.status, ready => {
      if (!ready) return
      queueMicrotask(() => stop())
      try {
        const before = JSON.stringify(show.draft)
        show.importShow(note.show)
        if (JSON.stringify(show.draft) !== before) toast('success', text.show, text.showHint)
      } catch (error) { toast('error', text.showFailed, error instanceof Error ? error.message : String(error)) }
    }, { immediate: true })
  })
}
