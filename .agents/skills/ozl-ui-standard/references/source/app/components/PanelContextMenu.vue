<template>
  <teleport to="body">
    <transition name="panel-context-menu" @after-enter="MeasureMenus">
      <div v-if="modelValue" class="PanelContextMenu__layer" @mousedown.self="Close" @contextmenu.prevent="Close">
        <div ref="root" class="PanelContextMenu" :class="{ 'PanelContextMenu--soft-focus': !focusOutline }" :style="rootStyle" role="menu" :aria-label="label || undefined" tabindex="-1" @keydown.stop="OnKeydown($event)">
          <template v-for="item in items" :key="item.key || item.label">
            <div v-if="item.type === 'divider'" class="PanelContextMenu__divider"></div>
            <div v-else-if="item.type === 'label'" class="PanelContextMenu__group-label">{{ item.label }}</div>
            <button
              v-else
              :ref="(el) => SetItemRef(item, el)"
              type="button"
              role="menuitem"
              tabindex="-1"
              :disabled="!!item.disabled"
              :aria-haspopup="HasChildren(item) ? 'menu' : undefined"
              :aria-expanded="HasChildren(item) ? IsSubmenuParent(item) : undefined"
              class="PanelContextMenu__item"
              :class="{
                danger: item.danger,
                disabled: item.disabled,
                active: hoveredKey === (item.key || item.label),
                'has-children': Array.isArray(item.children) && item.children.length > 0
              }"
              @mouseenter="OpenChildren(item)"
              @focus="OnItemFocus(item)"
              @click.stop="OnItemClick(item)"
            >
              <div class="PanelContextMenu__item-main">
                <i v-if="item.icon" class="bi PanelContextMenu__item-icon" :class="item.icon" aria-hidden="true"></i>
                <span>{{ item.label }}</span>
              </div>
              <i v-if="HasChildren(item)" class="bi bi-chevron-right PanelContextMenu__item-arrow" aria-hidden="true"></i>
            </button>
          </template>
        </div>

        <div
          v-if="submenuVisible"
          ref="submenu"
          class="PanelContextMenu PanelContextMenu--submenu"
          :class="{ 'PanelContextMenu--soft-focus': !focusOutline }"
          :style="submenuStyle"
          role="menu"
          :aria-label="submenuParent?.label"
          tabindex="-1"
          @keydown.stop="OnKeydown($event, true)"
        >
          <template v-for="item in submenuItems" :key="item.key || item.label">
            <div v-if="item.type === 'divider'" class="PanelContextMenu__divider"></div>
            <div v-else-if="item.type === 'label'" class="PanelContextMenu__group-label">
              <span>{{ item.label }}</span>
            </div>
            <button
              v-else
              type="button"
              role="menuitem"
              tabindex="-1"
              :disabled="!!item.disabled"
              class="PanelContextMenu__item"
              :class="{ danger: item.danger, disabled: item.disabled }"
              @click.stop="OnLeafClick(item)"
            >
              <div class="PanelContextMenu__item-main">
                <i v-if="item.icon" class="bi PanelContextMenu__item-icon" :class="item.icon" aria-hidden="true"></i>
                <span>{{ item.label }}</span>
              </div>
            </button>
          </template>
        </div>
      </div>
    </transition>
  </teleport>
</template>

<script>
export default {
  name: 'PanelContextMenu',
  props: {
    modelValue: {
      type: Boolean,
      default: false
    },
    focusOutline: {
      type: Boolean,
      default: true
    },
    label: {
      type: String,
      default: ''
    },
    x: {
      type: Number,
      default: 0
    },
    y: {
      type: Number,
      default: 0
    },
    items: {
      type: Array,
      default: () => []
    }
  },
  emits: ['update:modelValue', 'select'],
  data(){
    return {
      hoveredKey: '',
      submenuParent: null,
      submenuAnchor: null,
      itemRefs: {},
      returnFocus: null,
      rootSize: { width: 220, height: 0 },
      submenuSize: { width: 220, height: 0 }
    }
  },
  mounted(){
    window.addEventListener('resize', this.Close);
    window.addEventListener('scroll', this.OnWindowScroll, true);
    if(this.modelValue) this.OnOpen();
  },
  beforeUnmount(){
    window.removeEventListener('resize', this.Close);
    window.removeEventListener('scroll', this.OnWindowScroll, true);
  },
  deactivated(){
    this.Close(false);
  },
  watch: {
    modelValue(value){
      if(value) this.OnOpen();
      else this.ClearChildren();
    },
    items(){
      if(this.modelValue) this.$nextTick(this.MeasureMenus);
    },
    submenuVisible(value){
      if(value) this.$nextTick(this.MeasureMenus);
    }
  },
  methods: {
    ClearChildren(){
      this.hoveredKey = '';
      this.submenuParent = null;
      this.submenuAnchor = null;
    },
    Close(restoreFocus = true){
      this.ClearChildren();
      this.$emit('update:modelValue', false);
      if(restoreFocus !== false && this.returnFocus?.isConnected) this.returnFocus.focus({ preventScroll: true });
      this.returnFocus = null;
    },
    OnOpen(){
      this.returnFocus = document.activeElement;
      this.ClearChildren();
      this.$nextTick(() => {
        this.MeasureMenus();
        this.FocusItem(this.$refs.root, 0);
      });
    },
    MeasureMenus(){
      // The enter animation scales the painted rectangle; clamp against the final layout box instead.
      const root = this.$refs.root;
      const submenu = this.$refs.submenu;
      if(root) this.rootSize = { width: root.offsetWidth, height: root.offsetHeight };
      if(submenu) this.submenuSize = { width: submenu.offsetWidth, height: submenu.offsetHeight };
    },
    OnWindowScroll(event){
      if(!this.modelValue) return;
      if(this.$refs.root?.contains(event.target)){
        const menu = this.$refs.root;
        const anchor = this.submenuAnchor?.getBoundingClientRect();
        const viewport = menu.getBoundingClientRect();
        const top = viewport.top + menu.clientTop;
        if(anchor && (anchor.bottom <= top || anchor.top >= top + menu.clientHeight)){
          this.ClearChildren();
        } else if(this.submenuVisible){
          this.MeasureMenus();
        }
        return;
      }
      if(this.$refs.submenu?.contains(event.target)) return;
      this.Close();
    },
    HasChildren(item){
      return Array.isArray(item?.children) && item.children.length > 0;
    },
    IsSubmenuParent(item){
      return !!this.submenuParent && (this.submenuParent.key || this.submenuParent.label) === (item?.key || item?.label);
    },
    FocusItem(menu, index){
      const items = [...(menu?.querySelectorAll('[role="menuitem"]:not(:disabled)') || [])];
      if(!items.length) return menu?.focus({ preventScroll: true });
      const item = items[(index + items.length) % items.length];
      item.focus({ preventScroll: true });

      const viewport = menu.getBoundingClientRect();
      const rect = item.getBoundingClientRect();
      const top = viewport.top + menu.clientTop;
      const bottom = top + menu.clientHeight;
      const delta = rect.top < top ? rect.top - top : rect.bottom > bottom ? rect.bottom - bottom : 0;
      if(delta){
        const max = Math.max(0, menu.scrollHeight - menu.clientHeight);
        menu.scrollTop = Math.min(max, Math.max(0, menu.scrollTop + delta));
      }
    },
    OnKeydown(event, submenu = false){
      const menu = submenu ? this.$refs.submenu : this.$refs.root;
      const items = [...(menu?.querySelectorAll('[role="menuitem"]:not(:disabled)') || [])];
      const index = items.indexOf(document.activeElement);
      if(['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)){
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1);
        this.FocusItem(menu, next);
      } else if(event.key === 'ArrowRight' && !submenu){
        const item = this.items.find((entry) => this.itemRefs[entry.key || entry.label] === document.activeElement);
        if(this.HasChildren(item) && !item.disabled){
          event.preventDefault();
          this.OpenChildren(item);
          this.$nextTick(() => this.FocusItem(this.$refs.submenu, 0));
        }
      } else if(event.key === 'ArrowLeft' && submenu){
        event.preventDefault();
        const anchor = this.submenuAnchor;
        this.ClearChildren();
        anchor?.focus({ preventScroll: true });
      } else if(event.key === 'Escape' || event.key === 'Tab'){
        event.preventDefault();
        this.Close();
      }
    },
    SetItemRef(item, el){
      const key = item?.key || item?.label || '';
      if(!key) return;
      if(el) this.itemRefs[key] = el;
      else delete this.itemRefs[key];
    },
    OnItemFocus(item){
      this.hoveredKey = item?.key || item?.label || '';
      if(!this.IsSubmenuParent(item)){
        this.submenuParent = null;
        this.submenuAnchor = null;
      }
    },
    OpenChildren(item){
      if(item?.disabled) return;
      const key = item?.key || item?.label || '';
      this.hoveredKey = key;
      this.submenuParent = this.HasChildren(item) ? item : null;
      this.submenuAnchor = this.itemRefs[key] || null;
    },
    OnItemClick(item){
      if(item?.disabled) return;
      if(this.HasChildren(item)){
        this.OpenChildren(item);
        this.$nextTick(() => this.FocusItem(this.$refs.submenu, 0));
        return;
      }
      this.OnLeafClick(item);
    },
    OnLeafClick(item){
      if(item?.disabled) return;
      this.Close();
      this.$emit('select', item);
      if(typeof item?.action === 'function') item.action();
    },
    clampX(value, width = 220){
      const max = Math.max(12, window.innerWidth - width - 12);
      return Math.min(Math.max(12, value), max);
    },
    clampY(value, height = 280){
      const max = Math.max(12, window.innerHeight - height - 12);
      return Math.min(Math.max(12, value), max);
    },
    maxMenuHeightPx(){
      if(typeof window === 'undefined') return 320;
      const vh = window.innerHeight;
      return Math.min(Math.round(vh * 0.72), Math.max(160, vh - 24));
    }
  },
  computed: {
    rootStyle(){
      const cap = this.maxMenuHeightPx();
      return {
        left: `${this.clampX(this.x, this.rootSize.width)}px`,
        top: `${this.clampY(this.y, this.rootSize.height || cap)}px`
      };
    },
    submenuItems(){
      const parent = this.items.find(item => (item.key || item.label) === (this.submenuParent?.key || this.submenuParent?.label));
      return Array.isArray(parent?.children) ? parent.children : [];
    },
    submenuVisible(){
      return this.submenuItems.length > 0;
    },
    submenuStyle(){
      const cap = this.maxMenuHeightPx();
      const rect = this.submenuAnchor?.getBoundingClientRect?.();
      const width = this.submenuSize.width;
      const right = (rect?.right ?? this.x) + 6;
      const offsetX = this.clampX(right + width > window.innerWidth - 12 ? (rect?.left ?? this.x) - width - 6 : right, width);
      const offsetY = this.clampY(rect?.top ?? this.y, this.submenuSize.height || cap);
      return {
        left: `${offsetX}px`,
        top: `${offsetY}px`
      };
    }
  }
}
</script>
