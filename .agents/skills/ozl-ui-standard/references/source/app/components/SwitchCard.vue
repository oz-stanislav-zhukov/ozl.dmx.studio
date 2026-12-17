<template>
  <div class="SwitchCard">
    <button ref="toggle" type="button" role="switch" :aria-checked="selected" :aria-label="title || name" :disabled="disabled" @click="Switched" class="SwitchCard__wrap">
      <span class="SwitchCard__meta">
        <span v-if="title || $slots.title" class="SwitchCard__title"><slot name="title">{{ title }}</slot></span>
        <text v-if="text || $slots.text" class="SwitchCard__text"><slot name="text">{{ text }}</slot></text>
      </span>
      <span class="switch-btn" :class="[classes, {'big': is_big, 'error': is_error, 'switch-on': selected, 'switch-off': disabled, 'switch-bad': bad}]" >
        <span class="circle">
          <i v-if="icon" :class="`bi bi-${icon}`"></i>
        </span>
      </span>
    </button>
    <div class="SwitchCard__content">
      <slot name="content"></slot>
    </div>
    <div v-if="$slots.details && detailsRendered" ref="details" class="SwitchCard__details" :inert="!selected" :aria-hidden="!selected">
      <div class="SwitchCard__content"><slot name="details"></slot></div>
    </div>
  </div>
</template>

<script>
export default {
  name: 'SwitchCard',
  emits: ['switched', 'update:selected'],
  data(){
    return { detailsRendered: this.selected, detailsEpoch: 0, detailsMotion: null };
  },
  props: {
    title: {
      type: String,
      default: ''
    },
    text: {
      type: String,
      default: ''
    },
    name: {
      type: String,
      default: 'default'
    },
    icon: {
      type: String,
      default: ''
    },
    selected: {
      type: Boolean,
      default: false
    },
    disabled: {
      type: Boolean,
      default: false
    },
    bad: {
      type: Boolean,
      default: false
    },
    is_big: {
      type: Boolean,
      default: false
    },
    is_error: {
      type: Boolean,
      default: false
    },
    allow_model_update: {
      type: Boolean,
      default: true
    },
    classes: {
      type: [String, Array, Object],
      default: ''
    }
  },
  watch: {
    selected(value){ this.ToggleDetails(value); }
  },
  beforeUnmount(){
    this.detailsEpoch++;
    this.detailsMotion?.cancel();
  },
  methods: {
    async ToggleDetails(open){
      if(!this.$slots.details) return;
      const epoch = ++this.detailsEpoch;
      const previous = this.$refs.details;
      const restoreFocus = !open && previous?.contains(document.activeElement);
      // Read the animated presentation before cancelling so a quick reversal keeps its current height.
      const height = previous?.getBoundingClientRect().height || 0;
      const opacity = previous ? Number(getComputedStyle(previous).opacity) : 0;
      this.detailsMotion?.cancel();
      this.detailsMotion = null;
      if(open) this.detailsRendered = true;
      await this.$nextTick();
      if(epoch !== this.detailsEpoch) return;
      const details = this.$refs.details;
      if(!details) return;
      details.inert = !open;
      if(restoreFocus) this.$refs.toggle?.focus({ preventScroll: true });
      if(!details.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches){
        this.detailsRendered = open;
        return;
      }
      const motion = details.animate([
        { height: `${height}px`, opacity },
        { height: open ? `${details.scrollHeight}px` : '0px', opacity: open ? 1 : 0 }
      ], { duration: 200, easing: 'ease', fill: 'both' });
      this.detailsMotion = motion;
      try { await motion.finished; } catch { return; }
      if(epoch !== this.detailsEpoch) return;
      this.detailsRendered = open;
      this.detailsMotion = null;
      motion.cancel();
    },
    Switched(){
      if(this.disabled) return;
      this.$emit('switched', this.name, !this.selected);
      if(this.allow_model_update) this.$emit('update:selected', !this.selected);
    }
  }
}
</script>

<style lang="scss" scoped>
.SwitchCard__details {
  min-width: 0;
  overflow: hidden;
}

.SwitchCard__wrap {
  width: 100%;
  border: 0;
  color: inherit;
  font: inherit;
  text-align: left;

  &:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: -2px;
  }

  &:disabled {
    opacity: 0.55;
    cursor: default;
  }
}
</style>
