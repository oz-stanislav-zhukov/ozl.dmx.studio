<template>
  <div class="SwitchButton">
    <div class="SwitchButton__wrap">
      <div @click="Switched" class="switch-btn" :class="[classes, {'big': is_big, 'error': is_error, 'switch-on': selected, 'switch-off': disabled, 'switch-bad': bad}]" >
        <div class="circle">
          <i v-if="icon" :class="`bi bi-${icon}`"></i>
        </div>
      </div>
    </div>
    <label v-if="title" class="SwitchButton__label">{{ title }}</label>
  </div>
</template>

<script>
export default {
  name: 'SwitchButton',
  emits: ['switched', 'update:selected'],
  props: {
    title: {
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
  methods: {
    Switched(){
      if(this.disabled) return;
      this.$emit('switched', this.name, !this.selected);
      if(this.allow_model_update) this.$emit('update:selected', !this.selected);
    }
  }
}
</script>

<style lang="scss" scoped>
</style>