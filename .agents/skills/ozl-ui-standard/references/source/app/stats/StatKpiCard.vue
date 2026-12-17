<template>
  <article class="StatKpiCard" :class="deltaClass">
    <div class="StatKpiCard__head">
      <span class="StatKpiCard__title">{{ title }}</span>
      <span v-if="delta !== null" class="StatKpiCard__delta">{{ deltaPrefix }}{{ formatPercent(delta) }}</span>
    </div>
    <div class="StatKpiCard__value">{{ value }}</div>
  </article>
</template>

<script>
export default {
  name: 'StatKpiCard',
  props: {
    title: {
      type: String,
      default: ''
    },
    value: {
      type: [String, Number],
      default: 0
    },
    delta: {
      type: Number,
      default: null
    }
  },
  computed: {
    deltaClass(){
      if(this.delta === null) return '';
      if(this.delta > 0) return 'is-positive';
      if(this.delta < 0) return 'is-negative';
      return 'is-neutral';
    },
    deltaPrefix(){
      if(this.delta === null) return '';
      if(this.delta > 0) return '+';
      return '';
    }
  },
  methods: {
    formatPercent(v){
      return `${Math.abs(Number(v)).toFixed(1)}%`;
    }
  }
}
</script>

<style lang="scss">

</style>
