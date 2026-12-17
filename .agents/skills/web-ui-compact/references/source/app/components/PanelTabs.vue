<template>
  <div ref="tabs" class="PanelTabs" :style="{
    '--panel-tabs-control-top': controlTop,
    '--panel-tabs-mask-back': canScrollBack ? '0px' : '16px',
    '--panel-tabs-mask-forward': canScrollForward ? '0px' : '16px'
  }">
    <div ref="viewport" class="PanelTabs__viewport" @scroll.passive="UpdateScrollState" @wheel="OnWheel">
      <div ref="content" class="PanelTabs__content">
        <slot>
          <template v-for="item in items" :key="item.value">
            <button v-if="!item.is_hidden" type="button" :class="['PanelTabs__tab', { 'active': isActive(item.value) }]"
              @click="Click(item.value)" @focus="RevealTab($event.target)">
              {{ item.label }}
            </button>
          </template>
        </slot>
      </div>
    </div>
    <button v-if="hasOverflow" type="button" class="PanelTabs__scroll PanelTabs__scroll--back"
      :disabled="!canScrollBack" :aria-label="$t('general.back')" @click="Scroll(-1)">
      <i class="bi bi-chevron-left" aria-hidden="true"></i>
    </button>
    <button v-if="hasOverflow" type="button" class="PanelTabs__scroll PanelTabs__scroll--forward"
      :disabled="!canScrollForward" :aria-label="$t('general.next')" @click="Scroll(1)">
      <i class="bi bi-chevron-right" aria-hidden="true"></i>
    </button>
  </div>
</template>

<script>
export default {
  name: 'PanelTabs',
  emits: ['update:modelValue'],
  data(){
    return {
      hasOverflow: false,
      canScrollBack: false,
      canScrollForward: false,
      controlTop: '50%'
    };
  },
  mounted(){
    if(typeof ResizeObserver !== 'undefined'){
      this.scrollResizeObserver = new ResizeObserver(() => {
        this.UpdateScrollState();
        this.RevealActiveTab();
      });
      this.scrollResizeObserver.observe(this.$refs.viewport);
      this.scrollResizeObserver.observe(this.$refs.content);
    }
    this.UpdateScrollState();
    this.RevealActiveTab();
  },
  beforeUnmount(){
    this.scrollResizeObserver?.disconnect();
  },
  watch: {
    items: {
      deep: true,
      handler(){
        this.$nextTick(() => {
          this.UpdateScrollState();
          this.RevealActiveTab();
        });
      }
    },
    modelValue(){
      this.$nextTick(this.RevealActiveTab);
    }
  },
  props: {
    items: { type: Array, required: true },
    modelValue: { type: [String, Boolean, Object, Array, Number, null], required: true }
  },
  methods: {
    isActive(v){
      if(v === this.modelValue) return true;
      return false;
    },
    UpdateScrollState(){
      const el = this.$refs.viewport;
      if(!el) return;
      const maximum = Math.max(0, el.scrollWidth - el.clientWidth);
      this.hasOverflow = maximum > 1;
      this.canScrollBack = el.scrollLeft > 1;
      this.canScrollForward = el.scrollLeft < maximum - 1;

      const tab = this.$refs.content?.querySelector('.PanelTabs__tab') || this.$refs.content?.firstElementChild;
      if(tab){
        const row = tab.getBoundingClientRect();
        const root = this.$refs.tabs.getBoundingClientRect();
        this.controlTop = (row.top + row.height / 2 - root.top) + 'px';
      }
    },
    OnWheel(e){
      const el = this.$refs.viewport;
      if(!el || e.ctrlKey) return;
      const maximum = Math.max(0, el.scrollWidth - el.clientWidth);
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const target = Math.min(maximum, Math.max(0, el.scrollLeft + delta));
      if(target === el.scrollLeft) return;
      e.preventDefault();
      el.scrollLeft = target;
    },
    ScrollTo(left){
      const el = this.$refs.viewport;
      if(!el) return;
      const maximum = Math.max(0, el.scrollWidth - el.clientWidth);
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollTo({
        left: Math.min(maximum, Math.max(0, left)),
        behavior: reducedMotion ? 'instant' : 'smooth'
      });
    },
    Scroll(direction){
      const el = this.$refs.viewport;
      if(!el) return;
      this.ScrollTo(el.scrollLeft + direction * Math.max(160, el.clientWidth * 0.7));
    },
    RevealTab(tab){
      const el = this.$refs.viewport;
      if(!el || !tab) return;
      const viewport = el.getBoundingClientRect();
      const item = tab.getBoundingClientRect();
      const inset = this.hasOverflow ? 32 : 0;
      if(item.left < viewport.left + inset){
        this.ScrollTo(el.scrollLeft + item.left - viewport.left - inset);
      }
      else if(item.right > viewport.right - inset){
        this.ScrollTo(el.scrollLeft + item.right - viewport.right + inset);
      }
    },
    RevealActiveTab(){
      this.RevealTab(this.$refs.content?.querySelector('.PanelTabs__tab.active'));
    },
    Click(v){
      if(v === this.modelValue) return;
      this.$emit('update:modelValue', v);
    }
  }
};
</script>
<style scoped>
.PanelTabs__viewport {
  -webkit-mask-image: linear-gradient(to right, transparent, #000 16px, #000 calc(100% - 16px), transparent);
  mask-image: linear-gradient(to right, transparent, #000 16px, #000 calc(100% - 16px), transparent);
  -webkit-mask-repeat: no-repeat;
  mask-repeat: no-repeat;
  -webkit-mask-size: calc(100% + var(--panel-tabs-mask-back) + var(--panel-tabs-mask-forward)) 100%;
  mask-size: calc(100% + var(--panel-tabs-mask-back) + var(--panel-tabs-mask-forward)) 100%;
  -webkit-mask-position: calc(0px - var(--panel-tabs-mask-back)) 0;
  mask-position: calc(0px - var(--panel-tabs-mask-back)) 0;
  transition: translate .2s ease, mask-size .2s ease, mask-position .2s ease, -webkit-mask-size .2s ease, -webkit-mask-position .2s ease;
}
@media (prefers-reduced-motion: reduce) {
  .PanelTabs__viewport { transition: none; }
}
</style>
