<template>
  <div ref="viewport" class="DynamicVirtualGrid" tabindex="0" @scroll.passive="Scroll">
    <div v-if="isPaused" :style="{ height: `${layout.total}px` }" aria-hidden="true"></div>
    <div v-else class="DynamicVirtualGrid__content" :style="{ paddingTop: `${range.top}px`, paddingBottom: `${range.bottom}px`, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, columnGap: `${gap}px` }">
      <div
        v-for="entry in visibleEntries"
        :key="entry.key"
        :ref="element => ObserveCell(element, entry.key)"
        class="DynamicVirtualGrid__cell"
        :data-item-key="entry.key"
        :style="{ paddingBottom: `${gap}px` }"
      >
        <slot :item="entry.item" :item-key="entry.key"></slot>
      </div>
    </div>
    <slot v-if="!entries.length" name="empty"></slot>
  </div>
</template>

<script>
import { gridEntries, gridColumns, gridRows } from '../../modules/DynamicVirtualGrid.mjs'
import { measuredLayout, measuredRange, measuredAnchor, measuredAnchorTop } from '../../modules/MeasuredList.mjs'

export default {
  name: 'DynamicVirtualGrid',
  props: {
    items: { type: Array, required: true },
    itemKey: { type: [String, Function], default: 'id' },
    scope: { type: String, required: true },
    paused: { type: Boolean, default: false },
    estimate: { type: Number, default: 70 },
    overscan: { type: Number, default: 2 },
    gap: { type: Number, default: 10 },
    breakpoints: {
      type: Array,
      default: () => [
        { width: 0, columns: 1 }, { width: 700, columns: 2 },
        { width: 1050, columns: 3 }, { width: 1450, columns: 4 },
        { width: 1850, columns: 5 }
      ]
    }
  },
  data(){
    return { columns: 1, scrollTop: 0, viewportHeight: 400, rowHeights: new Map(), inactive: false };
  },
  computed: {
    isPaused(){ return this.paused || this.inactive; },
    entries(){ return gridEntries(this.items, this.itemKey); },
    rows(){ return gridRows(this.entries, this.columns); },
    layout(){ return this.LayoutFor(this.rows); },
    range(){ return measuredRange(this.layout, this.scrollTop, this.viewportHeight, this.overscan); },
    visibleRows(){ return this.rows.slice(this.range.start, this.range.end); },
    visibleEntries(){ return this.visibleRows.flatMap(row => row.cells); }
  },
  created(){
    this.elements = new Map();
    this.epoch = 0;
  },
  mounted(){
    this.rowObserver = new ResizeObserver(entries => {
      if(entries.some(entry => this.elements.get(entry.target.dataset.itemKey) === entry.target)) this.QueueMeasurements();
    });
    this.viewportObserver = new ResizeObserver(this.Measure);
    this.Resume();
  },
  activated(){ this.inactive = false; this.$nextTick(this.Resume); },
  deactivated(){ this.inactive = true; this.Suspend(); },
  beforeUnmount(){
    this.epoch++;
    this.Suspend();
    this.elements.clear();
  },
  watch: {
    rows(rows, previous){
      this.PrepareAnchor(previous);
      const keys = new Set(rows.map(row => row.key));
      for(const key of this.rowHeights.keys()) if(!keys.has(key)) this.rowHeights.delete(key);
      this.$nextTick(() => {
        this.FlushMeasurements();
        this.RestoreAnchor();
      });
    },
    scope(){ this.Reset(); },
    isPaused(value){
      if(value) this.Suspend();
      else this.$nextTick(this.Resume);
    }
  },
  methods: {
    LayoutFor(rows){ return measuredLayout(rows.map(row => row.key), this.rowHeights, this.estimate); },
    PrepareAnchor(rows = this.rows){
      if(this.pendingAnchor || !rows?.length || this.resetting) return;
      const viewport = this.$refs.viewport;
      const anchor = measuredAnchor(this.LayoutFor(rows), viewport?.scrollTop ?? this.scrollTop);
      if(!anchor) return;
      const cells = rows[anchor.index]?.cells || [];
      this.pendingAnchor = { key: cells[0]?.key, index: anchor.index * (rows[0]?.cells.length || 1), offset: anchor.offset };
    },
    RestoreAnchor(){
      if(!this.pendingAnchor || this.restoreScheduled || this.isPaused) return;
      const epoch = this.epoch;
      this.restoreScheduled = true;
      this.$nextTick(() => {
        if(epoch !== this.epoch) return;
        this.restoreScheduled = false;
        const viewport = this.$refs.viewport;
        if(this.isPaused || !viewport?.clientHeight || !this.pendingAnchor) return;
        const anchor = this.pendingAnchor;
        const index = this.entries.findIndex(entry => entry.key === anchor.key);
        const rowIndex = Math.floor((index < 0 ? Math.min(anchor.index, Math.max(0, this.entries.length - 1)) : index) / this.columns);
        const row = this.rows[rowIndex];
        const elements = row?.cells.map(cell => this.elements.get(cell.key)) || [];
        const height = elements.length && elements.every(Boolean)
          ? Math.max(...elements.map(element => element.getBoundingClientRect().height))
          : 0;
        if(height > 0) this.rowHeights.set(row.key, height);
        else if(row && (!this.rowHeights.has(row.key) || anchor.awaitingMeasurement === row.key)){
          // Regrouping can unmount the anchor row. Keep its interior offset until the
          // new row mounts, using enough provisional height to render that row.
          anchor.awaitingMeasurement = row.key;
          this.rowHeights.set(row.key, Math.max(this.estimate, anchor.offset + 1));
          viewport.scrollTop = this.layout.offsets[rowIndex] + anchor.offset;
          this.scrollTop = viewport.scrollTop;
          return;
        }
        viewport.scrollTop = row ? measuredAnchorTop(this.layout, { key: row.key, index: rowIndex, offset: anchor.offset }) : 0;
        this.scrollTop = viewport.scrollTop;
        this.pendingAnchor = null;
      });
    },
    Measure(){
      const viewport = this.$refs.viewport;
      if(this.isPaused || !viewport?.clientHeight || !viewport.clientWidth) return;
      const width = viewport.clientWidth;
      const columns = gridColumns(width, this.breakpoints);
      if(this.measuredWidth && width !== this.measuredWidth){
        this.PrepareAnchor();
        this.rowHeights.clear();
        if(columns === this.columns) this.FlushMeasurements();
      }
      this.measuredWidth = width;
      this.columns = columns;
      this.viewportHeight = viewport.clientHeight;
      this.$nextTick(() => this.QueueMeasurements());
      this.RestoreAnchor();
    },
    ObserveCell(element, key){
      const previous = this.elements.get(key);
      if(previous === element) return;
      if(previous) this.rowObserver?.unobserve(previous);
      if(element){
        this.elements.set(key, element);
        if(!this.isPaused) this.rowObserver?.observe(element);
        if(this.pendingAnchor) this.RestoreAnchor();
      } else this.elements.delete(key);
    },
    QueueMeasurements(){
      if(!this.measureFrame && !this.isPaused) this.measureFrame = requestAnimationFrame(this.FlushMeasurements);
    },
    FlushMeasurements(){
      cancelAnimationFrame(this.measureFrame);
      this.measureFrame = 0;
      if(this.isPaused) return;
      let changed = false;
      for(const row of this.visibleRows){
        const elements = row.cells.map(cell => this.elements.get(cell.key));
        if(elements.some(element => !element)) continue;
        const height = Math.max(0, ...elements.map(element => element.getBoundingClientRect().height));
        if(height <= 0 || Math.abs((this.rowHeights.get(row.key) || this.estimate) - height) < 0.5) continue;
        if(!changed) this.PrepareAnchor();
        this.rowHeights.set(row.key, height);
        changed = true;
      }
      if(changed) this.RestoreAnchor();
    },
    Scroll(){
      if(this.isPaused || this.scrollFrame) return;
      this.scrollFrame = requestAnimationFrame(() => {
        this.scrollFrame = 0;
        this.scrollTop = this.$refs.viewport?.scrollTop || 0;
      });
    },
    Reset(){
      this.epoch++;
      this.resetting = true;
      this.pendingAnchor = null;
      this.restoreScheduled = false;
      this.rowHeights.clear();
      this.scrollTop = 0;
      if(this.$refs.viewport) this.$refs.viewport.scrollTop = 0;
      this.$nextTick(() => { this.resetting = false; this.Measure(); });
    },
    Suspend(){
      this.epoch++;
      this.restoreScheduled = false;
      this.viewportObserver?.disconnect();
      this.rowObserver?.disconnect();
      cancelAnimationFrame(this.measureFrame);
      cancelAnimationFrame(this.scrollFrame);
      this.measureFrame = this.scrollFrame = 0;
    },
    Resume(){
      if(this.isPaused || !this.$refs.viewport) return;
      this.viewportObserver?.observe(this.$refs.viewport);
      for(const element of this.elements.values()) this.rowObserver?.observe(element);
      this.Measure();
      this.RestoreAnchor();
    }
  }
}
</script>

<style scoped>
.DynamicVirtualGrid {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  width: 100%;
  overflow: auto;
  overflow-anchor: none;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
}
.DynamicVirtualGrid__content {
  display: grid;
  align-items: start;
  box-sizing: border-box;
}
.DynamicVirtualGrid__cell { min-width: 0; }
.DynamicVirtualGrid:focus-visible { outline: 2px solid var(--color-accent); outline-offset: -2px; }
</style>
