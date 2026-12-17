<template>
  <router-link v-if="to" :to="to" class="FluentButton" :class="[getEffectsButton, fluent_name]"><i v-if="ico" :class="ico"></i>{{ title }}</router-link>
  <a v-else-if="href" :href="href" target="_blank" class="FluentButton" :class="[getEffectsButton, fluent_name]"><i v-if="ico" :class="ico"></i>{{ title }}</a>
  <a v-else class="FluentButton" :class="[getEffectsButton, fluent_name]"><i v-if="ico" :class="ico"></i>{{ title }}</a>
</template>

<script>
export default {
  name: 'FluentButton',
  props: {
    title: {
      type: String,
      default: ''
    },
    ico: {
      type: String,
      default: ''
    },
    to: {
      type: String,
      default: ''
    },
    href: {
      type: String,
      default: ''
    },
    fluent: {
      type: Boolean,
      default: true
    },
    fluent_name: {
      type: String,
      default: null
    }
  },
  computed: {
    getEffectsButton(){
      let c = '';
      if(this.fluent_name === null) c = `${c} primary`;
      return this.$state.app.ui.fluent && this.fluent ? `fluent fluent_not_br ${c}` : false;
    }
  }
}
</script>

<style lang="scss">

</style>