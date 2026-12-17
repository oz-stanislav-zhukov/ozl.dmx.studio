<template>
  <article class="StatsTopCard">
    <div class="StatsTopCard__head">
      <div>
        <h3>{{ title }}</h3>
        <p>{{ subtitle }}</p>
      </div>

      <PanelTabs v-if="tabs.length > 0" :model-value="modelValue" @update:model-value="$emit('update:modelValue', $event)" :items="tabs" />
    </div>

    <div class="StatsTopCard__list">
      <div v-for="(item, i) in items" :key="`it${i}`" class="row">
        <div class="row__bar" :style="`width:${getWidth(item.value)}%`"></div>
        <span class="row__name">{{ item.label }}</span>
        <span class="row__meta">({{ getPercent(item.value) }}%) {{ item.value }}</span>
      </div>

      <div v-if="items.length <= 0" class="row row--empty">{{ $t('panel.gstats.summary.no_data') }}</div>
    </div>
  </article>
</template>

<script>
import PanelTabs from '$PANEL/components/content/Tabs.vue'

export default {
  name: 'StatTopBars',
  emits: ['update:modelValue'],
  props: {
    title: {
      type: String,
      default: ''
    },
    subtitle: {
      type: String,
      default: ''
    },
    items: {
      type: Array,
      default: () => []
    },
    modelValue: {
      type: String,
      default: ''
    },
    tabs: {
      type: Array,
      default: () => []
    }
  },
  computed: {
    max(){
      const values = this.items.map(i => Number(i.value) || 0);
      return Math.max(...values, 1);
    },
    total(){
      const values = this.items.map(i => Number(i.value) || 0);
      return values.reduce((a, b) => a + b, 0) || 1;
    }
  },
  methods: {
    getWidth(v){
      return ((Number(v) || 0) / this.max) * 100;
    },
    getPercent(v){
      return (((Number(v) || 0) / this.total) * 100).toFixed(2);
    }
  },
  components: {
    PanelTabs
  }
}
</script>

<style lang="scss">

</style>
