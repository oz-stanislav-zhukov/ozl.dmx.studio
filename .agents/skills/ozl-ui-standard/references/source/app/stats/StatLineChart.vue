<template>
  <article class="StatsLineCard">
    <div class="StatsLineCard__head">
      <div>
        <h3>{{ title }}</h3>
        <p v-if="subtitle">{{ subtitle }}</p>
      </div>
      <slot name="controls"></slot>
    </div>

    <div class="StatsLineCard__legend" v-if="series.length > 0">
      <span
        v-for="(s, i) in series"
        :key="`l${i}`"
        class="StatsLineCard__legend-item"
        :class="{ 'is-off': !isSeriesVisible(i) }"
        @click="ToggleSeries(i)"
      >
        <i :style="`background:${s.color}`"></i>{{ s.name }}
      </span>
    </div>

    <div class="StatsLineCard__chart" ref="chart" @mousemove="OnMouseMove" @mouseleave="OnMouseLeave">
      <svg :viewBox="`0 0 ${chartWidth} ${chartHeight}`" aria-hidden="true">
        <g class="grid">
          <line v-for="n in 4" :key="`g${n}`" :x1="0" :y1="gridY(n)" :x2="chartWidth" :y2="gridY(n)" />
        </g>

        <line v-if="hoverIndex !== null" class="hover-line" :x1="hoverX" :y1="chartTop" :x2="hoverX" :y2="chartBottom" />

        <template v-for="(s, i) in normalizedSeries" :key="`s${s.__index}`">
          <path v-if="s.fill" class="area" :d="s.areaPath" :style="`fill:url(#fill-${uid}-${s.__index})`" />
          <path class="line" :class="{ dashed: s.dashed }" :d="s.path" :style="`stroke:${s.color}`" />

          <circle
            v-for="(p, pi) in s.points"
            :key="`p${i}_${pi}`"
            class="point"
            :class="{ 'point--active': hoverIndex === pi }"
            :cx="p.x"
            :cy="p.y"
            :r="hoverIndex === pi ? 6 : 4"
            :style="`fill:${s.color}; stroke:${s.color}`"
          />

          <defs>
            <linearGradient :id="`fill-${uid}-${s.__index}`" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" :stop-color="s.color" stop-opacity="0.35" />
              <stop offset="100%" :stop-color="s.color" stop-opacity="0" />
            </linearGradient>
          </defs>
        </template>
      </svg>

      <div v-if="hoverIndex !== null" class="StatsLineCard__tooltip" :style="tooltipStyle">
        <h4>{{ labels[hoverIndex] ?? '--' }}</h4>
        <p v-for="(item, i) in hoveredItems" :key="`tip${i}`"><i :style="`background:${item.color}`"></i>{{ item.name }}: <b>{{ item.value }}</b></p>
      </div>
    </div>

    <div class="StatsLineCard__x" :style="xGridStyle">
      <span v-for="(label, i) in labels" :key="`x${i}`">{{ label }}</span>
    </div>
  </article>
</template>

<script>
export default {
  name: 'StatLineChart',
  props: {
    title: {
      type: String,
      default: ''
    },
    subtitle: {
      type: String,
      default: ''
    },
    labels: {
      type: Array,
      default: () => []
    },
    series: {
      type: Array,
      default: () => []
    }
  },
  data(){
    return {
      uid: Math.random().toString(36).slice(2, 9),
      hoverIndex: null,
      chartWidth: 1000,
      chartHeight: 420,
      chartTop: 20,
      chartBottom: 336,
      resizeObserver: null,
      seriesVisibility: {}
    }
  },
  computed: {
    maxCount(){
      const fromSeries = Math.max(...this.series.map(s => (s.values ?? []).length), 0);
      return Math.max(this.labels.length, fromSeries, 1);
    },
    xGridStyle(){
      const cols = Math.max(this.labels.length, 1);
      return { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` };
    },
    hoverX(){
      if(this.hoverIndex === null) return 0;
      if(this.maxCount <= 1) return 0;
      return (this.hoverIndex / (this.maxCount - 1)) * this.chartWidth;
    },
    hoveredItems(){
      if(this.hoverIndex === null) return [];
      return this.visibleSeries.map((s) => ({
        name: s.name,
        color: s.color,
        value: (s.values ?? [])[this.hoverIndex] ?? 0
      }));
    },
    tooltipStyle(){
      if(this.hoverIndex === null) return {};
      const x = this.hoverX;
      if(x > this.chartWidth * 0.72) return { left: 'auto', right: '8px' };
      return { left: `${x + 12}px` };
    },
    maxValue(){
      const values = this.visibleSeries.flatMap(s => s.values ?? []);
      const max = Math.max(...values, 1);
      return max <= 0 ? 1 : max;
    },
    visibleSeries(){
      return this.series
        .map((s, i) => ({ ...s, __index: i }))
        .filter((s) => this.seriesVisibility[s.__index] !== false);
    },
    usableHeight(){
      return Math.max(this.chartBottom - this.chartTop, 1);
    },
    normalizedSeries(){
      const count = this.maxCount;

      return this.visibleSeries.map((s) => {
        const points = (s.values ?? []).map((v, i) => {
          const x = count <= 1 ? 0 : (i / (count - 1)) * this.chartWidth;
          const y = this.chartBottom - ((Number(v) || 0) / this.maxValue) * this.usableHeight;
          return { x, y };
        });

        const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
        const areaPath = points.length > 0
          ? `${path} L ${points[points.length - 1].x} ${this.chartBottom} L ${points[0].x} ${this.chartBottom} Z`
          : '';

        return {
          ...s,
          points,
          path,
          areaPath,
          dashed: !!s.dashed,
          fill: !!s.fill
        };
      });
    }
  },
  mounted(){
    this.SyncSeriesVisibility();
    this.UpdateChartSize();

    this.resizeObserver = new ResizeObserver(() => {
      this.UpdateChartSize();
    });

    if(this.$refs.chart) this.resizeObserver.observe(this.$refs.chart);
  },
  beforeUnmount(){
    if(this.resizeObserver) this.resizeObserver.disconnect();
  },
  watch: {
    series: {
      deep: true,
      handler(){
        this.SyncSeriesVisibility();
      }
    }
  },
  methods: {
    SyncSeriesVisibility(){
      const next = {};
      for(let i = 0; i < this.series.length; i++){
        next[i] = this.seriesVisibility[i] !== false;
      }
      this.seriesVisibility = next;
    },
    isSeriesVisible(index){
      return this.seriesVisibility[index] !== false;
    },
    ToggleSeries(index){
      this.seriesVisibility = {
        ...this.seriesVisibility,
        [index]: !(this.seriesVisibility[index] !== false)
      };
    },
    gridY(n){
      return this.chartTop + n * (this.usableHeight / 4);
    },
    UpdateChartSize(){
      const el = this.$refs.chart;
      if(!el) return;

      const width = Math.max(Math.round(el.clientWidth), 200);
      const height = Math.max(Math.round(el.clientHeight), 140);

      this.chartWidth = width;
      this.chartHeight = height;
      this.chartTop = 20;
      this.chartBottom = Math.max(height - 20, this.chartTop + 20);
    },
    OnMouseMove(e){
      const el = this.$refs.chart;
      if(!el) return;

      const rect = el.getBoundingClientRect();
      if(rect.width <= 0) return;

      const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
      const ratio = x / rect.width;
      const i = Math.round(ratio * (this.maxCount - 1));
      this.hoverIndex = Math.max(0, Math.min(i, this.maxCount - 1));
    },
    OnMouseLeave(){
      this.hoverIndex = null;
    }
  }
}
</script>

<style lang="scss">

</style>
