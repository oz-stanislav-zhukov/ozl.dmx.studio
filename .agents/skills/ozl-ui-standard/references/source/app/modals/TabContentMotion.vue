<template>
  <div class="TabContentMotion">
    <div ref="content" class="TabContentMotion__view"><slot /></div>
  </div>
</template>

<script>
export default {
  name: 'TabContentMotion',
  props: {
    value: { type: [String, Number], required: true },
    items: { type: Array, required: true }
  },
  watch: {
    value: {
      flush: 'post',
      handler(value, previous){
        this.motion?.cancel();
        const content = this.$refs.content;
        if(!content?.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const before = this.items.findIndex(item => item.value === previous);
        const after = this.items.findIndex(item => item.value === value);
        if(before < 0 || after < 0 || before === after) return;
        const offset = after > before ? 12 : -12;
        // Animate the current view without remounting forms, delaying input or queuing old tabs.
        this.motion = content.animate([
          { opacity: .35, transform: `translateX(${offset}px)` },
          { opacity: 1, transform: 'translateX(0)' }
        ], { duration: 200, easing: 'cubic-bezier(.2, .8, .2, 1)' });
      }
    }
  },
  beforeUnmount(){ this.motion?.cancel(); }
};
</script>

<style scoped>
.TabContentMotion {
  display: flow-root;
  min-width: 0;
  flex: none;
  overflow-x: clip;
}
@media (prefers-reduced-motion: reduce) {
  .TabContentMotion__view {
    opacity: 1 !important;
    transform: none !important;
  }
}
</style>
