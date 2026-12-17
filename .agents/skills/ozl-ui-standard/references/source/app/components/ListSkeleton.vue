<template>
  <div class="ListSkeleton" :class="`is-${shape}`" aria-hidden="true">
    <template v-if="shape === 'table'">
      <!-- Same grid as the page's own header row: every placeholder sits under its real column. -->
      <div
        v-for="row in rows"
        :key="row"
        class="ListSkeleton__row"
        :style="{ gridTemplateColumns: template, minHeight: `${rowHeight}px` }"
      >
        <div v-for="(cell, index) in cells" :key="index" class="ListSkeleton__cell" :class="cell.kind">
          <i v-if="cell.kind === 'person' || cell.kind === 'action'" class="sk"></i>
          <div v-if="cell.kind !== 'action'">
            <span class="sk" :style="{ width: BarWidth(row, index, 0) }"></span>
            <span v-if="cell.kind !== 'text'" class="sk" :style="{ width: BarWidth(row, index, 1) }"></span>
          </div>
        </div>
      </div>
    </template>
    <template v-else-if="shape === 'cards'">
      <div v-for="row in Math.min(rows, 4)" :key="row" class="ListSkeleton__card">
        <div class="ListSkeleton__card-head">
          <i class="sk"></i>
          <div><span class="sk"></span><span class="sk"></span></div>
          <span class="sk ListSkeleton__status"></span>
        </div>
        <div class="ListSkeleton__card-body"><span class="sk"></span><span class="sk"></span></div>
        <div class="ListSkeleton__card-meta"><span class="sk"></span><span class="sk"></span></div>
      </div>
    </template>
    <template v-else>
      <div v-for="row in rows" :key="row" class="ListSkeleton__line">
        <span class="sk" :style="{ width: BarWidth(row, 0, 0) }"></span>
        <span class="sk" :style="{ width: BarWidth(row, 1, 1) }"></span>
      </div>
    </template>
  </div>
</template>

<script>
// Loading placeholder for a list page. A page puts it into the #skeleton slot of VirtualCursorList (the list itself
// knows nothing about skeletons):
//   kind="table"  the columns are copied from the header row of the same list (the page's own grid)
//   kind="lines"  two quiet text lines per row, for rows without a table header
//   kind="cards"  bordered cards, for lists whose real rows are cards (the player modal panels)
export default {
  name: 'ListSkeleton',
  props: {
    kind: { type: String, default: 'table' },
    rows: { type: Number, default: 8 },
    rowHeight: { type: Number, default: 64 }
  },
  data() {
    return { cells: [], template: '' }
  },
  computed: {
    shape() {
      if (this.kind === 'table') return this.cells.length > 1 ? 'table' : 'lines'
      return this.kind
    }
  },
  mounted() {
    if (this.kind !== 'table') return
    this.ReadHeader()
    const head = this.Header()
    if (head && typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.ReadHeader())
      this.observer.observe(head)
    }
  },
  beforeUnmount() {
    this.observer?.disconnect()
  },
  methods: {
    /** The page's header row inside the list this skeleton is shown in. */
    Header() {
      return this.$el?.closest?.('.VirtualCursorList')?.querySelector('.VirtualCursorList__header')?.firstElementChild || null
    },
    ReadHeader() {
      const head = this.Header()
      if (!head || head.children.length < 2) {
        if (this.cells.length) this.cells = []
        return
      }
      const style = getComputedStyle(head)
      if (style.display !== 'grid' || !style.gridTemplateColumns || style.gridTemplateColumns === 'none') return
      const cells = [...head.children].map((child, index) => {
        const width = child.getBoundingClientRect().width
        return { kind: width < 64 ? 'action' : index > 0 && width >= 150 && index <= 2 ? 'person' : 'text' }
      })
      if (style.gridTemplateColumns !== this.template) this.template = style.gridTemplateColumns
      if (JSON.stringify(cells) !== JSON.stringify(this.cells)) this.cells = cells
    },
    /** Bars of different lengths per row/column so the placeholder does not look like a barcode. */
    BarWidth(row, column, line) {
      const seed = (row * 7 + column * 13 + line * 5) % 5
      return `${[78, 62, 88, 54, 70][seed] - (line ? 24 : 0)}%`
    }
  }
}
</script>

<style scoped>
.ListSkeleton { user-select: none; pointer-events: none; }
.ListSkeleton__row {
  display: grid;
  align-items: center;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  border-bottom: 1px solid var(--color-block-border, #eee);
}
.ListSkeleton__row:last-child { border-bottom: 0; }
.ListSkeleton__cell { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 0 5px 0 0; }
.ListSkeleton__cell:first-child { padding-left: 15px; }
.ListSkeleton__cell > div { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.ListSkeleton__cell span { display: block; flex: none; max-width: 100%; }
.ListSkeleton__cell span:nth-of-type(2) { height: 10px; }
.ListSkeleton__cell.action { justify-content: center; }
.ListSkeleton__cell.action i { width: 28px; height: 28px; border-radius: 8px; }
.ListSkeleton__cell.person i { width: 36px; height: 36px; border-radius: 50%; }
.ListSkeleton__cell i { flex: none; }

.ListSkeleton__line {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 8px;
  height: 56px;
  padding: 0 15px;
}
.ListSkeleton__line span { flex: none; max-width: 100%; }
.ListSkeleton__line span:nth-of-type(2) { height: 10px; }

.ListSkeleton__card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 164px;
  margin-bottom: 15px;
  padding: 12px;
  box-sizing: border-box;
  border: 1px solid var(--color-block-border, #eee);
  border-radius: 8px;
  background: var(--color-block);
}
.ListSkeleton__card-head { display: flex; align-items: center; gap: 10px; }
.ListSkeleton__card-head i { flex: none; width: 32px; height: 32px; border-radius: 50%; }
.ListSkeleton__card-head > div { display: flex; flex: 1; flex-direction: column; gap: 6px; }
.ListSkeleton__card-head > div span:first-child { width: 55%; }
.ListSkeleton__card-head > div span:last-child { width: 35%; height: 10px; }
.ListSkeleton__status { width: 28px; height: 18px; border-radius: 4px; }
.ListSkeleton__card-body { display: flex; flex-direction: column; gap: 10px; padding: 6px 0; }
.ListSkeleton__card-body span:first-child { width: 90%; }
.ListSkeleton__card-body span:last-child { width: 65%; }
.ListSkeleton__card-meta { display: flex; gap: 20px; margin-top: auto; }
.ListSkeleton__card-meta span { width: 30%; height: 10px; }
</style>
