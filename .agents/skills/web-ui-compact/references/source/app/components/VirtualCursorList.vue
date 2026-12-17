<template>
  <div
    ref="viewport"
    class="VirtualCursorList"
    :class="{ 'VirtualCursorList--measured': measureRows, 'VirtualCursorList--page': pageScroll }"
    :style="{ height: pageScroll ? undefined : height, '--virtual-viewport-width': viewportWidth ? `${viewportWidth}px` : '100%' }"
    :aria-busy="state.loading"
    :tabindex="pageScroll ? undefined : 0"
    @scroll.passive="Scroll"
  >
    <div class="VirtualCursorList__content" :style="{ minWidth }">
      <div ref="header" class="VirtualCursorList__header"><slot name="header"></slot></div>
      <div v-if="reverse" ref="sentinel" class="VirtualCursorList__sentinel" role="status" aria-live="polite">
        <template v-if="state.error && state.items.length">
          <span>{{ labels.error }}</span>
          <button type="button" class="FlexButton blur tborder" :disabled="state.loading" @click="Retry">{{ labels.retry }}</button>
        </template>
        <span v-else-if="state.loading && state.items.length">{{ labels.loading }}</span>
      </div>
      <!-- Reserve the visible space immediately, but only paint a skeleton for a slower first page. -->
      <div v-if="showInitialLoading" class="VirtualCursorList__loading" :class="{ 'is-visible': loadingView.visible }" :style="{ height: `${loadingHeight}px` }" aria-hidden="true">
        <slot name="skeleton"></slot>
      </div>
      <Transition name="cursor-list-content">
        <div v-if="!showInitialLoading" :style="{ paddingTop: `${range.top}px`, paddingBottom: `${range.bottom}px` }">
          <div
            v-for="row in visibleRows"
            :key="row.key"
            :ref="(element) => ObserveRow(element, row.key)"
            class="VirtualCursorList__row"
            :class="{ 'VirtualCursorList__row--grid': columns > 1, 'VirtualCursorList__row--clickable': columns === 1 && rowClickable(row.items[0]) }"
            :data-row-key="row.key"
            :style="rowStyle"
          >
            <slot v-for="(item, itemIndex) in row.items" :key="String(item[itemKey])" name="row" :item="item" :index="row.index + itemIndex"></slot>
          </div>
        </div>
      </Transition>
      <!-- The first page failed: the same error block as the page placeholders (icon, title, button). -->
      <div v-if="state.error && !state.items.length" class="VirtualCursorList__failed" role="alert">
        <slot name="error" :retry="Retry" :loading="state.loading" :error="state.error">
          <div class="PageInform">
            <div class="PageInform__block">
              <div class="PageInform__info">
                <i class="bi bi-exclamation-circle" aria-hidden="true"></i>
                <h2>{{ labels.error }}</h2>
              </div>
              <div class="PageInform__buttons">
                <button type="button" class="FlexButton blur tborder" :disabled="state.loading" :class="{ seload: state.loading }" @click="Retry">{{ labels.retry }}</button>
              </div>
            </div>
          </div>
        </slot>
      </div>
      <div
        v-if="!showInitialLoading && state.loaded && !state.items.length && !state.error"
        class="VirtualCursorList__empty"
      >
        <slot name="empty"></slot>
      </div>
      <div v-if="!reverse" ref="sentinel" class="VirtualCursorList__sentinel" role="status" aria-live="polite">
        <template v-if="state.error && state.items.length">
          <span>{{ labels.error }}</span>
          <button type="button" class="FlexButton blur tborder" :disabled="state.loading" @click="Retry">{{ labels.retry }}</button>
        </template>
        <span v-else-if="state.loading && state.items.length">{{ labels.loading }}</span>
      </div>
    </div>
  </div>
</template>

<script>
import { createCursorList, virtualRange } from '../../modules/CursorList.mjs'
import { createLoadingPresentation } from '../../modules/LoadingPresentation.mjs'
import {
  measuredLayout,
  measuredRange,
  measuredAnchor,
  measuredAnchorTop
} from '../../modules/MeasuredList.mjs'

export default {
  name: 'VirtualCursorList',
  emits: ['state'],
  props: {
    loadPage: { type: Function, required: true },
    scope: { type: String, required: true },
    itemKey: { type: String, default: 'id' },
    // Items per row (a card grid): the list is windowed by row, the last row may be shorter. Needs measure-rows when > 1.
    columns: { type: Number, default: 1 },
    rowHeight: { type: Number, default: 76 },
    rowClickable: { type: Function, default: () => false },
    measureRows: { type: Boolean, default: false },
    reverse: { type: Boolean, default: false },
    overscan: { type: Number, default: 5 },
    limit: { type: Number, default: 30 },
    height: { type: String, default: 'min(640px, calc(100dvh - 240px))' },
    minWidth: { type: String, default: '980px' },
    paused: { type: Boolean, default: false },
    // Use the nearest scrollable ancestor (the page/modal body) instead of an own scroll area.
    pageScroll: { type: Boolean, default: false },
    labels: {
      type: Object,
      default: () => ({
        loading: 'Loading',
        error: 'Could not load records',
        retry: 'Retry',
        end: 'All records loaded'
      })
    }
  },
  data() {
    return {
      inactive: false,
      state: { items: [], loading: false, loaded: false, hasMore: true, error: null },
      scrollTop: 0,
      viewportHeight: 400,
      viewportWidth: 0,
      headerHeight: 0,
      sentinelHeight: 44,
      loadingHeight: 320,
      loadingView: { pending: false, visible: false },
      stickToBottom: false,
      rowHeights: new Map()
    }
  },
  computed: {
    showInitialLoading() {
      return (!this.state.loaded && !this.state.error) || this.loadingView.pending
    },
    isPaused() {
      return this.paused || this.inactive
    },
    orderedItems() {
      return this.reverse ? [...this.state.items].reverse() : this.state.items
    },
    contentOffset() {
      return this.headerHeight + (this.reverse ? this.sentinelHeight : 0)
    },
    rowGroups() {
      const cols = Math.max(1, Math.floor(this.columns) || 1)
      const items = this.orderedItems
      const out = []
      for (let i = 0; i < items.length; i += cols) {
        const group = items.slice(i, i + cols)
        out.push({ key: String(group[0][this.itemKey]), items: group, index: i })
      }
      return out
    },
    rowStyle() {
      if (this.columns > 1) return { gridTemplateColumns: `repeat(${this.columns}, minmax(0, 1fr))` }
      return { height: this.measureRows ? undefined : `${this.rowHeight}px` }
    },
    measuredLayout() {
      return measuredLayout(
        this.rowGroups.map((row) => row.key),
        this.rowHeights,
        this.rowHeight
      )
    },
    range() {
      if (this.measureRows)
        return measuredRange(
          this.measuredLayout,
          this.scrollTop,
          this.viewportHeight,
          this.overscan,
          this.contentOffset
        )
      return virtualRange(
        this.rowGroups.length,
        this.scrollTop,
        this.viewportHeight,
        this.rowHeight,
        this.overscan,
        this.contentOffset
      )
    },
    visibleRows() {
      return this.rowGroups.slice(this.range.start, this.range.end)
    }
  },
  created() {
    this.rowElements = new Map()
    this.pendingMeasurements = new Map()
    this.layoutEpoch = 0
    this.loadingPresentation = createLoadingPresentation({ onChange: (view) => {
      this.loadingView = view
      if (!view.pending) this.$nextTick(() => {
        this.Measure()
        this.RestoreMeasuredAnchor()
        this.CheckEnd()
      })
    } })
    this.controller = createCursorList({
      limit: this.limit,
      keyOf: (item) => String(item[this.itemKey]),
      fetchPage: (query) => this.loadPage(query),
      onChange: (state) => {
        const initial = this.reverse && state.loaded && !this.state.loaded
        const changed =
          (this.measureRows || this.reverse) &&
          state.items !== this.state.items &&
          this.state.items.length &&
          !this.resetting
        if (initial) {
          this.stickToBottom = true
          this.pendingBottom = true
        } else if (changed) this.PrepareMeasuredAnchor()
        this.state = state
        if (state.error || this.isPaused) this.loadingPresentation.reset()
        else this.loadingPresentation.update(!state.loaded && !state.items.length && state.loading)
        if (initial || changed) this.RestoreMeasuredAnchor()
        this.$emit('state', state)
        this.$nextTick(this.CheckEnd)
      }
    })
  },
  mounted() {
    if (this.measureRows) {
      this.rowObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const key = entry.target.dataset.rowKey
          if (this.rowElements.get(key) !== entry.target) continue
          const size =
            entry.borderBoxSize?.[0]?.blockSize ?? entry.target.getBoundingClientRect().height
          if (size > 0) this.pendingMeasurements.set(key, { size, element: entry.target })
        }
        if (!this.measureFrame) this.measureFrame = requestAnimationFrame(this.FlushMeasurements)
      })
      for (const element of this.rowElements.values()) this.rowObserver.observe(element)
    }
    this.resizeObserver = new ResizeObserver(this.Measure)
    this.resizeObserver.observe(this.$refs.viewport)
    if (this.pageScroll) {
      this.scrollParent = this.FindScrollParent()
      if (this.scrollParent) {
        this.scrollParent.addEventListener('scroll', this.Scroll, { passive: true })
        this.resizeObserver.observe(this.scrollParent)
      }
    }
    this.resizeObserver.observe(this.$refs.header)
    this.resizeObserver.observe(this.$refs.sentinel)
    this.intersectionObserver = new IntersectionObserver(this.CheckEnd, {
      root: this.Scroller(),
      rootMargin: '160px'
    })
    this.intersectionObserver.observe(this.$refs.sentinel)
    this.Measure()
    this.reload()
  },
  activated() {
    this.inactive = false
    this.$nextTick(this.Resume)
  },
  deactivated() {
    this.inactive = true
    this.loadingPresentation.reset()
    this.controller.cancel()
  },
  beforeUnmount() {
    this.layoutEpoch++
    this.loadingPresentation.dispose()
    this.controller.dispose()
    this.scrollParent?.removeEventListener('scroll', this.Scroll)
    this.resizeObserver?.disconnect()
    this.intersectionObserver?.disconnect()
    this.rowObserver?.disconnect()
    this.rowElements.clear()
    cancelAnimationFrame(this.measureFrame)
    cancelAnimationFrame(this.scrollFrame)
  },
  watch: {
    columns() {
      // Rows regroup: old row heights do not apply any more.
      this.rowHeights.clear()
    },
    scope() {
      this.reload()
    },
    reverse() {
      this.reload()
    },
    paused(value) {
      if (value) this.controller.cancel()
      else this.$nextTick(this.Resume)
    }
  },
  methods: {
    FindScrollParent() {
      for (let node = this.$refs.viewport?.parentElement; node; node = node.parentElement) {
        const overflow = getComputedStyle(node).overflowY
        if (overflow === 'auto' || overflow === 'scroll') return node
      }
      return null
    },
    Scroller() {
      return (this.pageScroll && this.scrollParent) || this.$refs.viewport
    },
    ListOffset() {
      if (!this.pageScroll || !this.scrollParent) return 0
      const parent = this.scrollParent
      return (
        this.$refs.viewport.getBoundingClientRect().top -
        parent.getBoundingClientRect().top +
        parent.scrollTop
      )
    },
    GetScrollTop() {
      const scroller = this.Scroller()
      if (!scroller) return 0
      if (!this.pageScroll || !this.scrollParent) return scroller.scrollTop
      return Math.max(0, scroller.scrollTop - this.ListOffset())
    },
    SetScrollTop(value) {
      const scroller = this.Scroller()
      if (!scroller) return
      if (!this.pageScroll || !this.scrollParent) scroller.scrollTop = value
      else scroller.scrollTop = this.ListOffset() + Math.max(0, value)
    },
    Resume() {
      if (this.isPaused) return
      this.Measure()
      this.RestoreMeasuredAnchor()
      if (!this.state.loaded && !this.state.loading && !this.state.error) this.Load()
      else this.CheckEnd()
    },
    Measure() {
      if (this.isPaused || !this.$refs.viewport?.clientHeight) return
      const headerHeight = this.$refs.header?.offsetHeight || 0
      const sentinelHeight = this.$refs.sentinel?.offsetHeight || 0
      const offsetChanged =
        this.reverse &&
        (headerHeight !== this.headerHeight || sentinelHeight !== this.sentinelHeight)
      if (offsetChanged) this.PrepareMeasuredAnchor()
      if (this.measureRows) {
        const width = this.$refs.viewport.clientWidth
        if (this.measuredWidth && width !== this.measuredWidth) {
          this.PrepareMeasuredAnchor()
          this.rowHeights.clear()
          // Measure mounted cards at the new width before restoring an in-card offset.
          // An estimate may be shorter than that offset and would clamp it prematurely.
          for (const [key, element] of this.rowElements) {
            const size = element.getBoundingClientRect().height
            if (size > 0) this.rowHeights.set(key, size)
          }
          this.RestoreMeasuredAnchor()
        }
        this.measuredWidth = width
      }
      this.viewportWidth = this.$refs.viewport.clientWidth
      this.viewportHeight = ((this.pageScroll && this.scrollParent) || this.$refs.viewport).clientHeight
      const viewport = this.$refs.viewport
      if (this.pageScroll && this.scrollParent) {
        const bottomPadding = parseFloat(getComputedStyle(viewport.parentElement).paddingBottom) || 0
        this.loadingHeight = Math.max(0, this.scrollParent.getBoundingClientRect().bottom - viewport.getBoundingClientRect().top - bottomPadding - headerHeight - sentinelHeight)
      } else this.loadingHeight = Math.max(0, viewport.clientHeight - headerHeight - sentinelHeight)
      this.headerHeight = headerHeight
      this.sentinelHeight = sentinelHeight
      if (offsetChanged) this.RestoreMeasuredAnchor()
    },
    Scroll() {
      if (this.isPaused) return
      if (this.reverse) this.stickToBottom = this.IsNearBottom()
      if (this.scrollFrame) return
      this.scrollFrame = requestAnimationFrame(() => {
        this.scrollFrame = 0
        if (this.$refs.viewport?.clientHeight) this.scrollTop = this.GetScrollTop()
        this.CheckEnd()
      })
    },
    CheckEnd() {
      if (
        this.isPaused ||
        this.loadingView.pending ||
        this.state.loading ||
        this.measuredAnchorScheduled ||
        this.state.error ||
        !this.state.hasMore ||
        !this.$refs.viewport?.clientHeight
      )
        return
      if (this.reverse) {
        if (this.$refs.viewport.scrollTop <= this.contentOffset + 160) this.Load()
        return
      }
      const viewport = ((this.pageScroll && this.scrollParent) || this.$refs.viewport).getBoundingClientRect(),
        sentinel = this.$refs.sentinel.getBoundingClientRect()
      if (sentinel.top <= viewport.bottom + 160 && sentinel.bottom >= viewport.top) this.Load()
    },
    cancel() {
      this.controller.cancel()
    },
    Retry() {
      if (this.isPaused) return
      if ((this.state.error?.code || this.state.error?.name) === 'cursor_expired') this.reload()
      else this.Load()
    },
    async Load() {
      if (!this.isPaused) await this.controller.load()
    },
    reload() {
      if (!this.$refs.viewport) return
      this.layoutEpoch++
      this.pendingMeasuredAnchor = null
      this.pendingBottom = false
      this.stickToBottom = this.reverse
      this.measuredAnchorScheduled = false
      this.pendingMeasurements.clear()
      this.rowHeights.clear()
      this.anchorDelta = 0
      this.resetting = true
      this.loadingPresentation.reset()
      this.controller.reset(this.scope)
      this.resetting = false
      if (this.pageScroll) {
        if (this.GetScrollTop() > 0) this.SetScrollTop(0)
      } else this.$refs.viewport.scrollTop = 0
      this.scrollTop = 0
      this.$nextTick(this.Load)
    },
    ObserveRow(element, key) {
      if (!this.measureRows) return
      const previous = this.rowElements.get(key)
      if (previous === element) return
      if (previous) this.rowObserver?.unobserve(previous)
      if (element) {
        this.rowElements.set(key, element)
        this.rowObserver?.observe(element)
      } else this.rowElements.delete(key)
    },
    FlushMeasurements() {
      this.measureFrame = 0
      if (this.isPaused || !this.$refs.viewport?.clientHeight) {
        this.pendingMeasurements.clear()
        return
      }
      let changed = false
      const known = this.measuredLayout.index
      for (const [key, { size, element }] of this.pendingMeasurements) {
        if (this.rowElements.get(key) !== element) continue
        if (!known.has(key) || Math.abs((this.rowHeights.get(key) || 0) - size) < 0.5) continue
        if (!changed) this.PrepareMeasuredAnchor()
        this.rowHeights.set(key, size)
        changed = true
      }
      this.pendingMeasurements.clear()
      if (changed) this.RestoreMeasuredAnchor()
      this.$nextTick(this.CheckEnd)
    },
    IsNearBottom() {
      const viewport = this.$refs.viewport
      return !!viewport && viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 80
    },
    PrepareMeasuredAnchor() {
      if (this.pendingMeasuredAnchor || this.pendingBottom) return
      if (this.reverse && this.stickToBottom) {
        this.pendingBottom = true
        return
      }
      const top = this.$refs.viewport?.clientHeight ? this.GetScrollTop() : this.scrollTop
      if (!this.reverse && top <= this.contentOffset) return
      this.pendingAnchorGap = Math.min(0, top - this.contentOffset)
      this.pendingMeasuredAnchor = measuredAnchor(
        this.measuredLayout,
        Math.max(0, top - this.contentOffset)
      )
    },
    RestoreMeasuredAnchor() {
      if (this.isPaused || this.loadingView.pending || !this.$refs.viewport?.clientHeight) return
      if ((!this.pendingMeasuredAnchor && !this.pendingBottom) || this.measuredAnchorScheduled) return
      const epoch = this.layoutEpoch
      this.measuredAnchorScheduled = true
      this.$nextTick(() => {
        if (epoch !== this.layoutEpoch) return
        this.measuredAnchorScheduled = false
        const viewport = this.$refs.viewport
        if (this.isPaused || !viewport?.clientHeight) return
        if (viewport) {
          if (this.pendingBottom) viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight
          else if (this.pendingMeasuredAnchor)
            this.SetScrollTop(
              this.contentOffset +
                measuredAnchorTop(this.measuredLayout, this.pendingMeasuredAnchor) +
                (this.pendingAnchorGap || 0)
            )
          this.scrollTop = this.GetScrollTop()
        }
        this.pendingMeasuredAnchor = null
        this.pendingBottom = false
        this.$nextTick(this.CheckEnd)
      })
    },
    ShiftAnchor(delta) {
      if (!delta || this.scrollTop <= this.headerHeight) return
      this.anchorDelta = (this.anchorDelta || 0) + delta
      if (this.anchorPending) return
      this.anchorPending = true
      this.$nextTick(() => {
        this.anchorPending = false
        if (this.$refs.viewport) {
          this.SetScrollTop(this.GetScrollTop() + this.anchorDelta)
          this.scrollTop = this.GetScrollTop()
        }
        this.anchorDelta = 0
      })
    },
    upsert(item, position = 0) {
      const added = !this.state.items.some(
        (row) => String(row[this.itemKey]) === String(item[this.itemKey])
      )
      const at = Math.max(0, Math.min(this.state.items.length, Math.floor(Number(position)) || 0))
      const anchor = Math.max(0, Math.floor((this.GetScrollTop() - this.headerHeight) / this.rowHeight))
      this.controller.upsert(item, at)
      if (added && !this.measureRows && !this.reverse && (arguments.length === 1 || at <= anchor))
        this.ShiftAnchor(this.rowHeight)
    },
    remove(id) {
      const index = this.orderedItems.findIndex((item) => String(item[this.itemKey]) === String(id))
      this.controller.remove(id)
      if (this.measureRows) this.rowHeights.delete(String(id))
      if (!this.measureRows && !this.reverse && index >= 0 && index < this.range.start)
        this.ShiftAnchor(-this.rowHeight)
    }
  }
}
</script>

<style scoped>
.VirtualCursorList__row--clickable { cursor: pointer; }

.VirtualCursorList {
  overflow: auto;
  position: relative;
  min-height: 240px;
  overscroll-behavior: contain;
  overflow-anchor: none;
  scrollbar-width: thin;
  scrollbar-color: var(--color-block-border, #bbb) transparent;
}
.VirtualCursorList::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}
.VirtualCursorList::-webkit-scrollbar-thumb {
  border-radius: 6px;
  background: var(--color-block-border, #bbb);
}
.VirtualCursorList__header {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--color-block, #fff);
}
.VirtualCursorList__row {
  box-sizing: border-box;
}
.VirtualCursorList__loading {
  overflow: hidden;
  opacity: 0;
  transition: opacity .16s ease;
}
.VirtualCursorList__loading.is-visible { opacity: 1; }
.cursor-list-content-enter-active { transition: opacity .16s ease; }
.cursor-list-content-enter-from { opacity: 0; }
.VirtualCursorList__failed :deep(.PageInform) { height: auto; min-height: 0; }
.VirtualCursorList__failed .FlexButton { font-family: inherit; }
.VirtualCursorList__failed .FlexButton:hover { scale: 1; }
.VirtualCursorList__failed .FlexButton:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
.VirtualCursorList__row--grid {
  display: grid;
  gap: 14px;
  padding-bottom: 14px;
  align-items: stretch;
}
.VirtualCursorList--measured {
  scrollbar-gutter: stable;
}
.VirtualCursorList--page {
  overflow: visible;
  min-height: 0;
  overscroll-behavior: auto;
  scrollbar-gutter: auto;
}
.VirtualCursorList__sentinel,
.VirtualCursorList__failed {
  height: auto;
  padding: 48px 16px;
}
.VirtualCursorList__empty {
  position: sticky;
  left: 0;
  width: var(--virtual-viewport-width, 100%);
  max-width: 100%;
  box-sizing: border-box;
}
.VirtualCursorList__sentinel {
  min-height: 44px;
  padding: 8px 12px;
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--color-text-selected, #888);
  font-size: 12px;
}
.VirtualCursorList__sentinel button { font-family: inherit; }
.VirtualCursorList__empty {
  min-height: 160px;
  display: grid;
  place-items: center;
}
@media (prefers-reduced-motion: reduce) {
  .VirtualCursorList__loading,
  .cursor-list-content-enter-active { transition: none; }
  .VirtualCursorList__sentinel button {
    transition: none;
  }
}
</style>
