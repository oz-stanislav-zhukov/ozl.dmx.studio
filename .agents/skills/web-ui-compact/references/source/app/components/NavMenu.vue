<template>
  <section v-if="!loading" class="NavMenu block noscroll" :class="{'no_events': $state.app.context.id != id }">
    <template v-if="menu.length > 0">
      <MenuCard v-if="isMobile && use_ctx" :fluent="effects" :active_menu="active_menu" />

      <template v-if="!isMobile">
        <template v-for="(c, i) in menu" :key="`nav_${i}`">
          <MenuCard @clicked="MenuClicked" @aux-clicked="MenuAuxClicked" :before_activate="BeforeActivate" :menu="c" :active="active" :show_hidden="show_hidden" :fluent="effects" />
        </template>
      </template>
      <ContextMenu v-else-if="use_ctx && id" :id="id" :size="[0, 0]" :is_blur="$state.app.ui.blur" :is_fluent="$state.app.ui.fluent" :menu="ctx_menu" />
      <MultiSelect v-else-if="use_ctx" @select="SelectedMenu" :value="active" :options="menu" track-by="name" label="name" valueProp="id" :searchable="false" :placeholder="$t('general.menu')" :class="{'error': !active}" />
    </template>
    <template v-else-if="!isMobile">
      <MenuCard v-for="i in 12" :key="`nav_${i}`" />
    </template>
    <template v-else>
      <div class="nav_mobile_load seload"></div>
    </template>
  </section>
</template>

<script>
import MenuCard from './MenuCard.vue'

export default {
  name: 'NavMenu',
  emits: ['clicked', 'aux-clicked', 'update:search'],
  props: {
    before_activate: { type: Function, default: null },
    menu: {
      type: Array,
      default: () => []
    },
    id: {
      type: String,
      default: ''
    },
    active: {
      type: [Number, String],
      default: ''
    },
    effects: {
      type: Boolean,
      default: false
    },
    show_hidden: {
      type: Boolean,
      default: false
    },
    use_ctx: {
      type: Boolean,
      default: true
    },
    mobile_width: {
      type: Number,
      default: 900
    }
  },
  data(){
    return {
      loading: true,
      ctx_menu: [],
      active_menu: null
    }
  },
  mounted(){
    this.UpdateActiveMenu();
  },
  methods: {
    BeforeActivate(menu){ return this.before_activate?.(menu) === true; },
    UpdateActiveMenu(){
      this.ctx_menu = [];
      this.menu.forEach(m => {
        let menu = { id: m.id, classes: m.classes, is_error: !m, hidden: m.is_hidden, disabled: m.disabled };

        if(m.id){
          menu.title = m.name;
          menu.icon = m.ico;
          menu.classes = m.id == this.active ? 'primary' : '';
          menu.action = () => {
            if(this.BeforeActivate(m)) return;
            this.MenuClicked(m);
            if(m.action) m.action();
          };
        } else if(m.type){
          menu.type = m.type;
          menu.text = m.text;
          menu.title = m.title;
        }

        this.ctx_menu.push(menu);
      });

      this.menu.forEach((c) => {
        if(c.id == this.active) this.active_menu = c;
      });

      if(!this.active_menu) this.active_menu = this.menu[0];
      this.loading = false;
    },
    MenuClicked(c){
      this.$emit('clicked', c);
    },
    MenuAuxClicked(c){
      this.$emit('aux-clicked', c);
    },
    SelectedMenu(id){
      this.menu.forEach((c) => {
        if(c.id == id && !this.BeforeActivate(c)) this.MenuClicked(c);
      });
    }
  },
  computed: {
    isMobile(){
      return this.$state.page_state.width <= this.mobile_width;
    }
  },
  watch: {
    'active'(){
      this.UpdateActiveMenu();
    },
    'menu'(){
      this.UpdateActiveMenu();
    }
  },
  components: {
    MenuCard
  }
}
</script>

<style lang="scss" scoped>
.nav_mobile_load{
  height: 42px;
  width: 100%;
  border-radius: $input-radius;
  border: 1px solid var(--color-block-border);
}
</style>