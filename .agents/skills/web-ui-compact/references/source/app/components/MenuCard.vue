<template>
  <template v-if="isShow && (menu || active_menu)">
    <template v-if="menu">
      <div v-if="menu.type == 'separator'" class="separator"></div>
      <h5 v-else-if="menu.type == 'title'" class="NavMenu__title">{{ menu.title }}</h5>
      <text v-else-if="menu.type == 'text'" class="NavMenu__text">{{ menu.text }}</text>
      <div v-else-if="menu.type == 'head'" class="NavMenu__head">
        <h5>{{ menu.title }}</h5>
        <p v-if="menu.text">{{ menu.text }}</p>
      </div>
      <div v-else @click="Clicked" @mousedown.middle.prevent="AuxClicked" class="NavMenu__card" :class="[getClasses, getFluentStyle]">
        <div class="Meta">
          <h3 class="title" :class="{'active': menu.id == active}">
            <i v-if="menu.ico" :class="menu.ico"></i>
            {{ menu.name ?? 'MENU_NAME' }}
            <span v-if="menu.count">{{ menu.count ?? 0 }}</span>
          </h3>
        </div>
      </div>
    </template>
    <div v-else-if="active_menu" id="NavMenuSelect" class="NavMenu__card" @click="ClickMenuSelect" :class="[getClasses, getFluentStyle]">
      <div class="Meta">
        <h3 class="title">
          <i v-if="active_menu.ico" :class="active_menu.ico"></i>
          {{ active_menu.name ?? 'MENU_NAME' }}
          <span>{{ active_menu.count ?? 0 }}</span>
        </h3>
      </div>
    </div>
  </template>
  <div v-else-if="isShow" class="NavMenu__card seload" :class="getClasses"></div>
</template>

<script>
export default {
  name: 'NavMenu_Card',
  emits: ['clicked', 'aux-clicked'],
  props: {
    before_activate: { type: Function, default: null },
    menu: {
      type: Object,
      default: null
    },
    active_menu: {
      type: Object,
      default: null
    },
    active: {
      type: [Number, String],
      default: ''
    },
    show_hidden: {
      type: Boolean,
      default: false
    },
    is_mobile: {
      type: Boolean,
      default: false
    },
    fluent: {
      type: Boolean,
      default: false
    }
  },
  data(){
    return {
      loading: true
    }
  },
  created(){
    setTimeout(() => {
      this.loading = false;

      setTimeout(() => {
        this.bar_loading = false;
      }, 2000);
    }, this.$Func.RandByRange(500, 1200));
  },
  methods: {
    Clicked(){
      if(this.before_activate?.(this.menu)) return;
      this.$emit('clicked', this.menu);
      if(this.menu.action) this.menu.action();
    },
    AuxClicked(e){
      if(e?.button !== 1) return;
      this.$emit('aux-clicked', this.menu);
    },
    ClickMenuSelect(){
      if(this.$state.app.context.id == 'profile_menu'){
        this.$Page.CloseAllContext();
        return;
      }

      let el = document.getElementById('NavMenuSelect');
      let rect = el.getBoundingClientRect();
      this.$Page.OpenContext('profile_menu', rect.left, rect.bottom);
    }
  },
  computed: {
    getClasses(){
      let fluent_name = this.menu?.fluent ?? '';

      return [{
        'fluent fluent_not_br fluent_only_hover fluent_big': this.$state.app.ui.fluent && this.fluent
      }, fluent_name, {'seload': this.menu?.is_loading}]
    },
    isShow(){
      return (!this.menu?.is_hidden || this.show_hidden) && !this.menu?.is_disabled;
    },
    getFluentStyle(){
      if(this.$state.GetSettings('minimize_fluent') || this.fluent || !this.$state.app.ui.fluent) return '';
      return 'fluent fluent_not_br fluent_only_hover fluent_big';
    }
  },
  components: {

  }
}
</script>
