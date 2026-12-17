<template>
  <div v-if="is_show && $vm.isTablet()" @click="CloseForce()" class="ContextMobileCloser" :class="{'active': is_active, 'blur': $state.app.ui.blur && is_blur}"></div>
  <div v-if="is_show" class="ContextMenu" :id="`ctx_${tag}`" :class="[{'mobile': $vm.isTablet(), 'blur': $state.app.ui.blur && is_blur && !$state.GetSettings('minimize_blur') && (!$vm.isTablet() || ($vm.isTablet() && $state.GetSettings('allow_ctx_mobile_blur'))), 'error': is_error, 'active': is_active, 'debug': is_debug, 'sx': isScrollX, 'sy': isScrollY}, classes]" :style="getStyle">
    <div @mouseleave="Close($event)" class="ContextCloser">
      <template v-if="is_debug">
        <p>{{ id }}</p>
        <p>Tag: {{ tag }}</p>
        <p>X: {{ position[0] }}</p>
        <p>Y: {{ position[1] }}</p>
        <p>W: {{ size[0] }}</p>
        <p>H: {{ size[1] }}</p>
        <p>B: {{ is_blur }}</p>
        <p>F: {{ is_fluent }}</p>
      </template>
    </div>
    <div class="ContextBody" :id="`ctx_${tag}_body`" :class="{'relative': size[1] <= 0}">
      <slot name="body"></slot>
      <template v-for="(r, i) in (menu.length == 0 ? test_menu : menu)" :key="`ctx_${tag}_m${i}`">
        <template v-if="!r.hidden">
          <div v-if="r.type == 'separator'" class="separator" :class="r.classes"></div>
          <h5 v-else-if="r.type == 'title'" class="title" :class="r.classes">{{ r.title }}</h5>
          <text v-else-if="r.type == 'text'" class="text" :class="r.classes">{{ r.text }}</text>
          <div v-else-if="r.type == 'head'" class="head">
            <h5>{{ r.title }}</h5>
            <p v-if="r.text">{{ r.text }}</p>
          </div>
          <div v-else @click="ButtonClicked(r)" class="ContextButton" :class="[{'fluent fluent_only_hover': $state.app.ui.fluent && is_fluent && (!$vm.isTablet() || ($vm.isTablet() && $state.GetSettings('allow_ctx_mobile_effect'))), 'disabled': r.disabled, 'error red': r.is_error}, r.classes]">
            <i v-if="r.icon" :class="r.icon"></i>
            {{ r.title }}
          </div>
        </template>
      </template>
    </div>
  </div>
</template>

<script>
export default {
  name: 'ContextMenu',
  emits: ['clickMenu'],
  props: {
    id: {
      type: String,
      default: ''
    },
    menu: {
      type: Array,
      default: () => { return [] }
    },
    is_debug: {
      type: Boolean,
      default: false
    },
    disabled: {
      type: Boolean,
      default: false
    },
    is_error: {
      type: Boolean,
      default: false
    },
    size: {
      type: Array,
      default: () => { return [180, 250] }
    },
    pos: {
      type: Array,
      default: () => { return [65, 65] }
    },
    is_blur: {
      type: Boolean,
      default: true
    },
    is_fluent: {
      type: Boolean,
      default: true
    },
    stop_close: {
      type: Boolean,
      default: false
    },
    classes: {
      type: [String, Array, Object],
      default: ''
    }
  },
  data(){
    return {
      el: null,
      el_body: null,
      tag: this.$Func.GenCode(6),
      is_show: this.is_debug,
      is_active: this.is_debug,
      scroll_interval: false,
      is_scroll_x: false,
      is_scroll_y: false,
      position: this.pos,
      test_menu: [
        { id: '', title: 'Test Context Menu', icon: '', classes: '', is_error: false, hidden: false, disabled: false },
        { id: '', title: 'Active', icon: 'bi bi-check-lg', classes: 'active', is_error: false, hidden: false, disabled: false },
        { id: '', title: 'Primary', icon: 'bi bi-check-lg', classes: 'primary', is_error: false, hidden: false, disabled: false },
        { id: '', title: 'Error', icon: 'bi bi-x-lg', classes: '', is_error: true, hidden: false, disabled: false },
        { id: '', title: 'Success', icon: 'bi bi-check2-circle', classes: 'secondary', is_error: false, hidden: false, disabled: false },
        { id: '', title: 'Info', icon: 'bi bi-info-square', classes: 'info', is_error: false, hidden: false, disabled: false },
        { id: '', title: 'Warning', icon: 'bi bi-exclamation-diamond', classes: 'yellow', is_error: false, hidden: false, disabled: false },
        { id: '', title: 'Mic', icon: 'bi bi-mic', classes: 'red', is_error: false, hidden: false, disabled: false },
        { id: '', title: 'House', icon: 'bi bi-house', classes: 'orange', is_error: false, hidden: false, disabled: false },
        { id: '', title: 'Phone', icon: 'bi bi-phone', classes: 'purple', is_error: false, hidden: false, disabled: false },
      ]
    }
  },
  methods: {
    ContextHandler(){
      this.is_active = false;
      if(this.$state.app.context.id != this.id || this.disabled) {
        if(this.is_show) setTimeout(() => { this.is_show = false; }, 200);
        return;
      } else this.is_show = false;

      this.$nextTick(() => {
        this.is_show = true;
        this.el = document.getElementById(`ctx_${this.tag}`);
        this.el_body = document.getElementById(`ctx_${this.tag}_body`);
        this.PositionHandler();
        this.ScrollHandler();
        
        setTimeout(() => {
          this.is_active = true;
        }, 20);
      });
    },
    PositionHandler(){
      if(this.$state.app.context.id != this.id || this.disabled) return;

      const width = window.innerWidth;
      const height = window.innerHeight;

      let p = this.$state.app.context.position;
      let sx = this.size[0] < 150 ? 150 : this.size[0];
      let sy = this.size[1] < 150 ? 150 : this.size[1];
      let tx = p[0] + sx;
      let ty = p[1] + sy;
      /*let x = (tx > width) ? (p[0] - (tx - width)) : p[0];
      let y = (ty > height) ? (p[1] - (ty - height)) : p[1];*/

      let x = (tx > width) ? (p[0] - sx) : p[0];
      let y = (ty > height) ? (p[1] - sy) : p[1];

      this.position = [x, y];
      this.$Debug.log('Context Position', `[X: ${x}, Y: ${y}], [W: ${sx}, H: ${sy}], [TX: ${tx}, TY: ${tx}]`);
    },
    async ScrollHandler(){
      this.ScrollCalc();
      await this.$Func.Sleep(5);
      this.ScrollCalc();
      await this.$Func.Sleep(5);
      this.ScrollCalc();
    },
    ScrollCalc(){
      if(!this.el_body) this.el_body = document.getElementById(`ctx_${this.tag}_body`);
      this.is_scroll_x = this.el_body?.scrollWidth > this.el_body?.clientWidth && !this.$vm.isTablet();
      this.is_scroll_y = this.el_body?.scrollHeight > this.el_body?.clientHeight && !this.$vm.isTablet();
    },
    Close(e){
      e.stopPropagation();
      this.el = document.getElementById(`ctx_${this.tag}`);
      if(!this.el?.contains(e.relatedTarget) && !this.stop_close) this.CloseForce(); // && !this.is_debug
    },
    CloseForce(){
      this.$Page.CloseContext(this.id);
    },

    ButtonClicked(r){
      if(r.disabled) return;
      if(r.action) r.action();
      this.$emit('clickMenu', r);
      this.CloseForce();
    }
  },
  computed: {
    getStyle(){
      if(this.$vm.isTablet()) return '';
      let r = `top: ${this.position[1]}px; left: ${this.position[0]}px;`;

      const width = window.innerWidth;
      const height = window.innerHeight;

      r = this.size[0] <= 0 ? `${r} width: ${this.el_body?.scrollWidth + 20}px; max-width: clamp(150px, ${width - this.position[0]}px, 500px);` : `${r} width: ${this.size[0]}px;`;
      r = this.size[1] <= 0 ? `${r} height: ${this.el_body?.clientHeight + 10}px; max-height: clamp(150px, ${height - this.position[1]}px, 500px);` : `${r} min-height: ${this.size[1]}px;`;
      return r;
    },
    isScrollX(){
      return this.is_scroll_x;
    },
    isScrollY(){
      return this.is_scroll_y;
    }
  },
  mounted(){
    //this.scroll_interval = setInterval(() => { this.ScrollHandler(); }, 100);
    this.ScrollHandler();
  },
  beforeUnmount(){
    clearInterval(this.scroll_interval);
  },
  watch: {
    '$state.app.context.id': 'ContextHandler',
    '$state.app.context.position': 'ContextHandler',
    '$state.platform.view_mode': 'ScrollHandler'
  },
  components: {
    
  }
}
</script>

<style lang="scss" scoped>
</style>