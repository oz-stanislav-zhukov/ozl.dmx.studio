import type { HelperStatus } from './types'

// The console sends its status itself over one held connection. When it is not
// there (older helper, lost link) the store asks in the usual way.
const FRESH_MS = 1000
const RETRY_MS = 5000

export class StatusStream {
  private source: EventSource | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private heard = -Infinity
  private wanted = false
  private readonly accept: (status: HelperStatus) => void
  constructor(accept: (status: HelperStatus) => void) { this.accept = accept }

  get fresh() { return this.wanted && performance.now() - this.heard < FRESH_MS }

  set(wanted: boolean) {
    if (wanted === this.wanted) return
    this.wanted = wanted
    if (wanted) this.open()
    else this.close()
  }
  private close() {
    clearTimeout(this.retry)
    this.source?.close()
    this.source = undefined
    this.heard = -Infinity
  }
  private open() {
    this.close()
    const source = this.source = new EventSource('/api/status/stream')
    source.onmessage = event => {
      if (source !== this.source) return
      let status: HelperStatus
      try { status = JSON.parse(event.data) } catch { return }
      if (!status?.config || typeof status.running !== 'boolean') return
      this.heard = performance.now()
      this.accept(status)
    }
    source.onerror = () => {
      if (source !== this.source) return
      source.close()
      this.retry = setTimeout(() => { if (this.wanted) this.open() }, this.fresh ? 300 : RETRY_MS)
    }
  }
}
