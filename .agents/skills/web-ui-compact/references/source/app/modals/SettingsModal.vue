<template>
  <div class="ModalCenter" v-backdrop-close="close">
    <div class="SettingsModal" :class="{ 'is-wide': !!openSection }">
      <div class="SettingsModal__header">
        <div class="SettingsModal__meta">
          <h3>{{ $t('settings.modal.title') }}</h3>
          <p>{{ $t('settings.modal.text') }}</p>
        </div>
        <button type="button" class="SettingsModal__close" :aria-label="$t('settings.modal.close')" @click="close">
          <i class="bi bi-x-lg"></i>
        </button>
      </div>

      <PanelTabs v-model="tab" :items="tabs" />

      <div class="SettingsModal__body">
        <TabContentMotion :value="tab" :items="tabs">
        <section v-if="tab === 'appearance'" class="SettingsModal__section">
          <div class="SettingsModal__field-group">
            <label class="SettingsModal__label">{{ $t('settings.visual.interface') }}</label>
            <div class="SettingsModal__selects">
              <MultiSelect :can-clear="false" :can-deselect="false" v-model="selected.lang" :options="languages_menu" track-by="id" label="name" valueProp="id" :searchable="false" :placeholder="$t('general.language')" :class="{'error': !selected.lang}" />
              <MultiSelect :can-clear="false" :can-deselect="false" v-model="selected.theme" :options="themes_menu" track-by="id" label="name" valueProp="id" :searchable="false" :placeholder="$t('settings.theme')" :class="{'error': selected.theme < 0 || selected.theme == null}" />
            </div>
          </div>
          <div class="SettingsModal__note">
            <i class="bi bi-cloud-check"></i>
            <span>{{ $t('settings.visual.texts.cloud') }}</span>
          </div>
        </section>

        <section v-else-if="tab === 'effects'" class="SettingsModal__section">
          <div class="SettingsModal__switches">
            <div v-tippy="Hint('settings.modal.hints.fluent')"><SwitchCard v-model:selected="$state.app.ui.fluent" :title="$t('settings.visual.fluent.2')" /></div>
            <div v-tippy="Hint('settings.modal.hints.material_click')"><SwitchCard v-model:selected="$state.app.ui.material_click" :title="$t('settings.visual.material_click')" /></div>
            <div v-tippy="Hint('settings.modal.hints.blur')"><SwitchCard v-model:selected="$state.app.ui.blur" :title="$t('settings.visual.blur.1')" /></div>
            <div v-tippy="Hint('settings.modal.hints.particles')"><SwitchCard v-model:selected="$state.app.ui.particles" :title="$t('settings.visual.particles')" /></div>
            <SwitchCard v-if="$state.app.ui.blur" v-model:selected="$state.app.settings.minimize_blur" :title="$t('settings.visual.minimize_blur')" />
            <SwitchCard v-if="$state.app.ui.fluent" v-model:selected="$state.app.settings.minimize_fluent" :title="$t('settings.visual.minimize_fluent')" />
            <SwitchCard v-if="$state.app.ui.blur && !$state.app.settings.minimize_blur" v-model:selected="$state.app.settings.allow_ctx_mobile_blur" :title="$t('settings.visual.allow_ctx_mobile_blur')" />
            <SwitchCard v-if="($state.app.ui.fluent && !$state.app.settings.minimize_fluent) || $state.app.ui.material_click" v-model:selected="$state.app.settings.allow_ctx_mobile_effect" :title="$t('settings.visual.allow_ctx_mobile_effect')" />
          </div>
          <div class="SettingsModal__note">
            <i class="bi bi-pc-display"></i>
            <span>{{ $t('settings.visual.texts.local') }}</span>
          </div>
        </section>

        <section v-else-if="tab === 'navigation'" class="SettingsModal__section">
          <div class="SettingsModal__switches">
            <!-- Reports and checks open from lists as a page (off, default) or over the current page in a modal. -->
            <SwitchCard v-model:selected="$state.app.settings.records_as_modal" :title="$t('settings.modal.records_modal')" :text="$t('settings.modal.records_modal_text')">
              <template #details>
                <div class="SettingsModal__record-options">
                  <SwitchCard
                    v-for="section in recordSectionKeys"
                    :key="section"
                    :selected="recordSections[section]"
                    :title="RecordSectionLabel(section)"
                    @update:selected="SetRecordSection(section, $event)"
                  />
                </div>
              </template>
            </SwitchCard>
            <div v-if="!$vm.isMobile()" v-tippy="Hint('settings.modal.hints.tabs')">
              <SwitchCard v-model:selected="$state.app.settings.sub_header_as_tabs" :title="$t('settings.visual.sub_header_as_tabs')" :text="$t('panel.first_setup.tabs_text')">
                <template #content>
                  <div class="SettingsModal__badge-row">
                    <span class="SettingsModal__badge">{{ $t('panel.first_setup.experimental') }}</span>
                  </div>
                </template>
                <template #details>
                  <div>
                    <SwitchCard v-model:selected="$state.app.settings.sidebar_open_in_main" :title="$t('settings.modal.sidebar_open_in_main')" :text="$t('settings.modal.sidebar_open_in_main_text')" />
                  </div>
                </template>
              </SwitchCard>
            </div>
          </div>
          <div v-if="$vm.isMobile()" class="SettingsModal__note">
            <i class="bi bi-phone"></i>
            <span>{{ $t('panel.first_setup.tabs_mobile_note') }}</span>
          </div>
        </section>

        <section v-else-if="tab === 'hotkeys'" class="SettingsModal__section">
          <div class="SettingsModal__note">
            <i class="bi bi-keyboard"></i>
            <span>{{ $t('settings.hotkeys.intro') }}</span>
          </div>
          <input v-if="keyRows.length > 8" v-model="keySearch" class="FlexInput" type="search" autocomplete="off" :placeholder="$t('settings.hotkeys.search')" :aria-label="$t('settings.hotkeys.search')" />
          <p v-if="keyGroups.length === 0" class="SettingsModal__empty" role="status">{{ $t('settings.hotkeys.empty') }}</p>
          <div v-for="group in keyGroups" :key="group.id" class="SettingsModal__keygroup">
            <h4 class="SettingsModal__kicker">{{ group.title }}</h4>
            <div v-for="row in group.rows" :key="row.id" class="SettingsModal__keyrow" :class="{ 'is-recording': recordingId === row.id }">
              <div class="SettingsModal__keymeta">
                <b>{{ row.title }}<span v-if="row.isNew" class="SettingsModal__badge SettingsModal__badge--new">{{ $t('settings.hotkeys.new') }}</span></b>
                <span>{{ row.desc }}</span>
                <span v-if="keyErrorId === row.id && keyError" class="SettingsModal__keyerror" role="alert">{{ keyError }}</span>
              </div>
              <div class="SettingsModal__keyctl">
                <span v-if="recordingId === row.id" class="SettingsModal__recording" role="status">{{ $t('settings.hotkeys.recording') }}</span>
                <span v-else-if="row.combo" class="SettingsModal__combo"><kbd v-for="(cap, i) in Caps(row.combo)" :key="i">{{ cap }}</kbd></span>
                <span v-else class="SettingsModal__unbound">{{ $t('settings.hotkeys.unbound') }}</span>
                <button type="button" class="SettingsModal__keybtn SettingsModal__keybtn--edit" @click="recordingId === row.id ? StopRecord() : StartRecord(row.id)">{{ recordingId === row.id ? 'Esc' : $t('settings.hotkeys.change') }}</button>
                <button v-if="!row.isDefault" type="button" class="SettingsModal__keybtn SettingsModal__keybtn--icon" v-tippy="Hint('settings.hotkeys.reset_tip')" :aria-label="$t('settings.hotkeys.reset')" @click="ResetKey(row.id)"><i class="bi bi-arrow-counterclockwise"></i></button>
              </div>
            </div>
          </div>
          <p v-if="recordingId" class="SettingsModal__keyhint">{{ $t('settings.hotkeys.recording_hint') }}</p>
          <div class="SettingsModal__keyfoot">
            <button type="button" class="PanelModalButton" :disabled="!hasCustomKeys" @click="ResetAllKeys">{{ $t('settings.hotkeys.reset_all') }}</button>
          </div>
        </section>

        <section v-else-if="tab === 'account'" class="SettingsModal__section">
          <div class="SettingsModal__drill" @keydown.esc="OnDrillEsc">
            <div class="SettingsModal__pane" :class="{ 'is-hidden': !!openSection }" :inert="!!openSection">
              <div class="SettingsModal__links">
                <template v-for="link in links" :key="link.id">
                  <button v-if="!link.is_hidden" type="button" class="SettingsModal__link" :data-section="link.id" @click="OpenSection(link.id)">
                    <span class="SettingsModal__link-icon"><i :class="link.ico" aria-hidden="true"></i></span>
                    <span class="SettingsModal__link-title">{{ link.name }}</span>
                    <i class="bi bi-chevron-right SettingsModal__link-arrow" aria-hidden="true"></i>
                  </button>
                </template>
              </div>
            </div>
            <div class="SettingsModal__pane is-after" :class="{ 'is-hidden': !openSection }" :inert="!openSection">
              <template v-if="renderedLink">
                <div class="SettingsModal__bar">
                  <button ref="backBtn" type="button" class="SettingsModal__back" @click="CloseSection">
                    <i class="bi bi-chevron-left" aria-hidden="true"></i>{{ $t('settings.modal.back') }}
                  </button>
                  <b class="SettingsModal__bar-title">{{ renderedLink.name }}</b>
                </div>
                <div class="SettingsModal__embed" @focusout="MarkTouched">
                  <component :is="renderedLink.component" :key="renderedLink.key" v-bind="renderedLink.props" />
                </div>
              </template>
            </div>
          </div>
        </section>
        </TabContentMotion>
      </div>

      <div class="SettingsModal__actions">
        <button type="button" class="PanelModalButton" @click="OpenPage('visual')">
          <i class="bi bi-box-arrow-up-right"></i> {{ $t('settings.modal.all_settings') }}
        </button>
        <button type="button" class="PanelModalButton p" @click="close">
          {{ $t('settings.modal.close') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script>
import { backdropClose } from '@/engine/directives/BackdropClose.mjs';
import { defineAsyncComponent, markRaw } from 'vue'
import VisualSettingsMixin from '$PANEL/mixins/VisualSettingsMixin.js'
import TabContentMotion from '$PANEL/components/content/TabContentMotion.vue'
import Hotkeys, { GROUPS, comboFromEvent, formatCombo } from '$MODULES/Hotkeys.mjs'
import { RECORD_MODAL_SECTION_DEFAULTS, normalizeRecordModalSections } from '$MODULES/RecordOpenPreferences.mjs'

// Те же компоненты, что рисует страница /settings; здесь они встраиваются без баннера (provide settingsEmbedded).
const sections = {
  account: markRaw(defineAsyncComponent(() => import('$DOMAINS/ozprotect/pages/new/settings/Account.vue'))),
  security: markRaw(defineAsyncComponent(() => import('$DOMAINS/ozprotect/pages/new/settings/Security.vue'))),
  applications: markRaw(defineAsyncComponent(() => import('$DOMAINS/ozprotect/pages/new/settings/Applications.vue'))),
  sessions: markRaw(defineAsyncComponent(() => import('$DOMAINS/ozprotect/pages/new/settings/Sessions.vue'))),
  developer_apps: markRaw(defineAsyncComponent(() => import('$DOMAINS/ozprotect/pages/new/settings/DeveloperApps.vue'))),
  notify: markRaw(defineAsyncComponent(() => import('$DOMAINS/ozprotect/pages/new/settings/Notify.vue'))),
  staff: markRaw(defineAsyncComponent(() => import('$DOMAINS/ozprotect/pages/new/settings/Staff.vue'))),
  server: markRaw(defineAsyncComponent(() => import('$DOMAINS/ozprotect/pages/new/settings/Server.vue'))),
  plugin: markRaw(defineAsyncComponent(() => import('$DOMAINS/ozprotect/pages/new/settings/Plugin.vue'))),
  delegated_server: markRaw(defineAsyncComponent(() => import('$DOMAINS/ozprotect/pages/new/settings/DelegatedServerSettings.vue')))
};
const subSections = ['staff', 'server', 'plugin'];

export default {
  name: 'SettingsModal',
  components: { TabContentMotion },
  directives: { backdropClose },
  mixins: [VisualSettingsMixin],
  watch: {
    // Открытие с query.tab (например по «?») сразу показывает нужную вкладку.
    '$state.app.modal.query': {
      immediate: true,
      handler(query){
        // Parked under another modal (e.g. the avatar crop) the query belongs to that modal: leave it alone.
        if(this.$state.app.modal.id !== 'SettingsModal') return;
        if(query?.tab === 'hotkeys' && !this.$vm.isMobile()) this.tab = 'hotkeys';
        if(query) query.onEsc = this.OnEsc;
      }
    },
    tab(){
      this.StopRecord();
    }
  },
  provide(){
    return { settingsEmbedded: true };
  },
  data(){
    return {
      tab: 'appearance',
      openSection: null,
      renderedSection: null,
      keySearch: '',
      keyVersion: 0,
      recordingId: '',
      keyError: '',
      keyErrorId: ''
    };
  },
  mounted(){
    this.unsubscribeKeys = Hotkeys.subscribe(() => { this.keyVersion++; });
  },
  beforeUnmount(){
    clearTimeout(this.sectionTimer);
    this.StopRecord();
    this.unsubscribeKeys?.();
  },
  methods: {
    SetRecordSection(section, selected){
      if(!Object.prototype.hasOwnProperty.call(RECORD_MODAL_SECTION_DEFAULTS, section)) return;
      this.$state.app.settings.records_modal_sections = { ...this.recordSections, [section]: !!selected };
    },
    RecordSectionLabel(section){
      if(section === 'transfers'){
        const selected = this.$state.ozprotect?.selected;
        return this.$t(Number(selected?.info?.server?.game ?? selected?.info?.game) === 6 ? 'settings.modal.records_beds' : 'settings.modal.records_transfers');
      }
      return this.$t(`panel.menus.${section === 'alerts' ? 'notify' : section}`);
    },
    // The wrapper row is the tooltip anchor: SwitchCard has no single root element to attach to.
    Hint(key){
      return { content: this.$t(key), placement: 'top', offset: [0, 8], delay: [1000, 0], touch: ['hold', 700], appendTo: () => document.body };
    },
    // Красная рамка невалидного поля показывается только после того, как поле потрогали.
    MarkTouched(event){
      const el = event.target?.closest?.('.FlexInput, .multiselect');
      if(el) el.setAttribute('data-touched', '1');
    },
    Caps(combo){
      const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
      return formatCombo(combo, { mac });
    },
    StartRecord(id){
      this.StopRecord();
      this.recordingId = id;
      this.keyError = '';
      this.keyErrorId = '';
      Hotkeys.setRecording(true);
      window.addEventListener('keydown', this.OnRecordKey, true);
    },
    StopRecord(){
      if(this.recordingId) window.removeEventListener('keydown', this.OnRecordKey, true);
      this.recordingId = '';
      Hotkeys.setRecording(false);
    },
    OnRecordKey(e){
      if(!this.recordingId) return;
      e.preventDefault();
      e.stopPropagation();
      const id = this.recordingId;
      const bare = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
      if(e.key === 'Escape' && bare) return this.StopRecord();
      if(e.key === 'Backspace' && bare){
        Hotkeys.setCombo(id, null);
        return this.StopRecord();
      }
      const combo = comboFromEvent(e);
      if(!combo) return;
      const result = Hotkeys.setCombo(id, combo);
      if(result.ok) return this.StopRecord();
      const other = result.with ? this.keyRows.find((r) => r.id === result.with) : null;
      this.keyErrorId = id;
      this.keyError = this.$t(`settings.hotkeys.errors.${result.error}`, { name: other?.title || '' });
    },
    ResetKey(id){
      this.StopRecord();
      this.keyError = '';
      Hotkeys.reset(id);
    },
    ResetAllKeys(){
      this.StopRecord();
      this.keyError = '';
      Hotkeys.resetAll();
    },
    OpenSection(id){
      clearTimeout(this.sectionTimer);
      this.renderedSection = id;
      this.openSection = id;
      this.$nextTick(() => this.$refs.backBtn?.focus?.({ preventScroll: true }));
    },
    CloseSection(){
      const id = this.openSection;
      this.openSection = null;
      // Раздел остаётся в DOM, пока список возвращается с анимацией.
      this.sectionTimer = setTimeout(() => { this.renderedSection = null; }, 320);
      this.$nextTick(() => {
        const btn = [...(this.$el?.querySelectorAll?.('.SettingsModal__link') || [])].find((el) => el.dataset.section === id);
        btn?.focus?.({ preventScroll: true });
      });
    },
    // Esc в раскрытом разделе возвращает к списку, а не закрывает всё окно (вызывается из глобального обработчика).
    OnEsc(){
      if(!this.openSection) return false;
      this.CloseSection();
      return true;
    },
    OnDrillEsc(event){
      if(this.openSection){
        event.stopPropagation();
        event.preventDefault();
        this.CloseSection();
      }
    },
    close(){
      this.$Page.CloseModal('SettingsModal');
    },
    OpenPage(act){
      this.close();
      this.$router.push(`/settings?act=${act}`);
    }
  },
  computed: {
    recordSectionKeys(){ return Object.keys(RECORD_MODAL_SECTION_DEFAULTS); },
    recordSections(){ return normalizeRecordModalSections(this.$state.app.settings.records_modal_sections); },
    keyRows(){
      void this.keyVersion;
      return Hotkeys.list().map((a) => ({ ...a, title: this.$t(a.titleKey), desc: this.$t(a.descKey) }));
    },
    hasCustomKeys(){
      return this.keyRows.some((r) => r.isCustom);
    },
    keyGroups(){
      const query = this.keySearch.trim().toLowerCase();
      const match = (r) => !query || `${r.title} ${r.desc} ${this.Caps(r.combo || '').join(' ')}`.toLowerCase().includes(query);
      return GROUPS
        .map((id) => ({ id, title: this.$t(`settings.hotkeys.groups.${id}`), rows: this.keyRows.filter((r) => r.group === id && match(r)) }))
        .filter((g) => g.rows.length);
    },
    renderedLink(){
      const link = this.links.find((l) => l.id === this.renderedSection && !l.is_hidden);
      if(!link) return null;
      if(['server', 'plugin'].includes(link.id) && !this.$User.IsProjectOwner()){
        return { ...link, key: `delegated-${link.id}`, component: sections.delegated_server, props: { initialTab: link.id } };
      }
      return { ...link, component: sections[link.id], props: subSections.includes(link.id) ? { sub: true } : {} };
    },
    isActiveServer(){
      return this.$state.ozprotect.selected.project_id != 0 && this.$state.ozprotect.selected.server_id != 0;
    },
    tabs(){
      return [
        { value: 'appearance', label: this.$t('settings.menu.visual') },
        { value: 'effects', label: this.$t('settings.visual.effects') },
        { value: 'navigation', label: this.$t('settings.modal.navigation') },
        { value: 'hotkeys', label: this.$t('settings.hotkeys.tab'), is_hidden: this.$vm.isMobile() },
        { value: 'account', label: this.$t('settings.modal.pages'), is_hidden: !this.links.some((l) => !l.is_hidden) },
      ];
    },
    // Те же пункты и условия показа, что в меню страницы /settings.
    links(){
      const server = !this.isActiveServer || !this.$Func.isOwnerOrAdmin();
      return [
        { id: 'account', name: this.$t('settings.menu.account'), ico: 'bi bi-person', is_hidden: !this.$user.authed },
        { id: 'security', name: this.$t('settings.menu.security'), ico: 'bi bi-shield-shaded', is_hidden: !this.$user.authed },
        { id: 'applications', name: this.$t('applications.title'), ico: 'bi bi-app', is_hidden: !this.$user.authed || this.$User.IsLegacyAuth() },
        { id: 'sessions', name: this.$t('applications.sessions'), ico: 'bi bi-display', is_hidden: !this.$user.authed || this.$User.IsLegacyAuth() },
        { id: 'developer_apps', name: this.$t('applications.developer'), ico: 'bi bi-code-slash', is_hidden: !this.$user.authed || this.$User.IsLegacyAuth() },
        { id: 'notify', name: this.$t('settings.menu.notify'), ico: 'bi bi-app-indicator', is_hidden: !this.$user.authed },
        { id: 'staff', name: this.$t('settings.menu.server.staff'), ico: 'bi bi-people', is_hidden: server },
      ];
    }
  }
}
</script>

<style scoped lang="scss">
.SettingsModal__actions .PanelModalButton{ display: inline-flex; align-items: center; justify-content: center; gap: 10px; }
.SettingsModal{
  gap: 14px;
  width: 100%;
  max-width: 560px;
  transition: max-width .28s cubic-bezier(.2, .8, .2, 1);
  max-height: calc(100% - 60px);
  border-radius: 12px;
  border: 1px solid var(--color-border-primary);
  background: var(--color-block);
  padding: 18px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  -moz-user-select: none;
  user-select: none;

  &.is-wide{
    max-width: 760px;
    height: min(720px, calc(100% - 60px));
  }

  @media (width <= 620px) {
    max-height: 100%;
    border-radius: 0;
  }

  &__header{
    gap: 12px;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
  }

  &__meta{
    gap: 6px;
    display: flex;
    flex-direction: column;

    h3{
      margin: 0;
      font-size: 18px;
      line-height: 1.2;
      font-weight: 700;
      color: var(--color-text);
    }

    p{
      margin: 0;
      font-size: 13px;
      line-height: 1.35;
      text-wrap: balance;
      color: var(--color-text-selected);
    }
  }

  &__close{
    flex: 0 0 30px;
    width: 30px;
    height: 30px;
    border: 0;
    font-size: 12px;
    border-radius: 8px;
    background: var(--color-button);
    color: var(--color-text);
    cursor: pointer;
    transition: .2s;
    display: flex;
    align-items: center;
    justify-content: center;

    &:hover{
      transition: 0s;
      background: var(--color-button-hover);
    }

    &:active{
      scale: 0.95;
    }
  }

  &__body{
    min-height: 180px;
    flex: 1 1 auto;
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--color-block-border) transparent;
    overscroll-behavior: contain;
    padding-right: 2px;
    display: flex;
    flex-direction: column;
  }

  &__section{
    gap: 14px;
    display: flex;
    flex-direction: column;
  }

  &__field-group{
    gap: 10px;
    display: flex;
    flex-direction: column;
  }

  &__label{
    font-size: 13px;
    font-weight: 600;
    color: var(--color-text-selected);
  }

  &__selects,
  &__switches{
    gap: 10px;
    display: flex;
    flex-direction: column;
  }

  &__badge-row{
    display: flex;
    justify-content: flex-start;
  }

  &__badge{
    padding: 4px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: .02em;
    text-transform: uppercase;
    color: var(--color-text-primary);
    background: color-mix(in srgb, var(--color-text-primary) 12%, transparent);
    border: 1px solid color-mix(in srgb, var(--color-text-primary) 18%, transparent);
  }

  &__note{
    gap: 10px;
    display: flex;
    align-items: flex-start;
    padding: 12px 14px;
    border-radius: 10px;
    background: var(--color-bg);
    border: 1px solid var(--color-block-border);
    color: var(--color-text-selected);
    font-size: 13px;
    line-height: 1.35;
    text-wrap: pretty;

    i{
      margin-top: 1px;
      color: var(--color-text-primary);
    }
  }

  &__drill{
    overflow-x: clip;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  &__pane{
    grid-area: 1 / 1;
    min-width: 0;
    transform: none;
    opacity: 1;
    visibility: visible;
    transition: transform .28s cubic-bezier(.2, .8, .2, 1), opacity .28s ease, visibility 0s;

    &.is-hidden{
      max-height: 0;
      overflow: hidden;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translateX(-40px);
      transition: transform .28s cubic-bezier(.2, .8, .2, 1), opacity .28s ease, visibility 0s .28s, max-height 0s .28s;
    }

    &.is-after.is-hidden{
      transform: translateX(40px);
    }
  }

  &__bar{
    gap: 10px;
    margin-bottom: 10px;
    padding-bottom: 8px;
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--color-block);
    display: flex;
    align-items: center;
  }

  &__bar-title{
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14px;
    font-weight: 600;
    color: var(--color-text);
  }

  &__back{
    gap: 4px;
    flex: none;
    padding: 5px 10px 5px 6px;
    border: 1px solid var(--color-block-border);
    border-radius: 8px;
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
    transition: .2s;
    display: inline-flex;
    align-items: center;

    &:hover{
      transition: 0s;
      background: var(--color-button-hover);
    }

    &:focus-visible{
      outline: 2px solid var(--color-accent);
      outline-offset: 1px;
    }
  }

  &__embed{
    min-width: 0;
    -moz-user-select: text;
    user-select: text;

    // Страничные компоненты показываются без рамок страницы, баннера и боковых колонок.
    :deep(.ContentBlock){
      width: 100%;
      min-height: 0;
      margin: 0;
      padding: 0;
      border: 0;
      border-radius: 0;
      background: none;
      box-shadow: none;
      backdrop-filter: none;
    }
    :deep(.ContentBlock__layout),
    :deep(.ContentBlock__inner),
    :deep(.ContentBlock__body){
      width: 100%;
      min-width: 0;
      margin: 0;
      padding: 0;
      gap: 12px;
      border: 0;
      background: none;
      box-shadow: none;
    }
    :deep(.ContentBlock__body){ display: flex; flex-direction: column; }
    :deep(.ContentBlock__section),
    :deep(.ContentBlock__block){
      margin: 0;
      padding: 0;
      gap: 10px;
      border: 0;
      border-radius: 0;
      background: none;
      box-shadow: none;
      width: 100%;
      min-width: 0;
      display: flex;
      flex-direction: column;
    }
    :deep(.ContentBlock_header){ gap: 2px; align-items: flex-start; }
    :deep(.ContentBlock_header .cbh_title){
      margin: 0;
      font-size: 11px;
      line-height: 1.3;
      font-weight: 700;
      letter-spacing: .06em;
      text-transform: uppercase;
      text-align: left;
      color: var(--color-text-selected);
    }
    :deep(.ContentBlock_header .cbh_text){
      margin: 0;
      font-size: 12px;
      line-height: 1.35;
      text-wrap: balance;
      text-align: left;
      color: var(--color-text-selected);
    }
    :deep(.WideColumn),
    :deep(.WideColumn__section),
    :deep(.WideColumn__line),
    :deep(.WideColumn_rows){ width: 100%; max-width: none; min-width: 0; padding: 0; margin: 0; }
    :deep(.WideColumn_rows){ display: flex; flex-direction: column; gap: 8px; }
    :deep(.FlexInput){
      width: 100%;
      min-width: 0 !important;
      box-sizing: border-box;
      border-radius: 8px;
      font-size: 13px;
    }
    :deep(.PersonalAccountForm),
    :deep(.PersonalNotificationForm){ max-width: none; }
    :deep(.PersonalNotificationForm__hint),
    :deep(.PersonalAccountForm__contacts > p){ text-wrap: balance; }
    :deep(.PersonalAccountForm__fields),
    :deep(.PersonalAccountForm__contacts){ gap: 10px; }
    :deep(.PersonalAccountForm label > span),
    :deep(.PersonalAccountForm__field > label){
      font-size: 11px;
      font-weight: 600;
      color: var(--color-text-selected);
    }
    :deep(.PersonalAccountForm__actions),
    :deep(.PersonalNotificationForm__actions),
    :deep(.ContentBlock__nav.no_block){
      gap: 8px;
      margin: 0 -2px;
      padding: 10px 2px 2px;
      position: sticky;
      bottom: 0;
      z-index: 2;
      flex-direction: row-reverse;
      justify-content: flex-start;
      flex-wrap: wrap;
      border-top: 1px solid var(--color-block-border);
      background: var(--color-block);
      display: flex;
      align-items: center;
    }
    // Те же размеры, что у PanelModalButton, вместо кнопок страницы.
    :deep(.PersonalAccountForm button:not(.SwitchCard__wrap):not(.AccountGameLinks__info)),
    :deep(.PersonalNotificationForm button:not(.SwitchCard__wrap)){
      padding: 8px 14px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      border: 1px solid var(--color-block-border);
      background: var(--color-button);
      color: var(--color-text);
    }
    :deep(.PersonalAccountForm button.p),
    :deep(.PersonalNotificationForm button.p){
      background: var(--color-button-accent);
      color: var(--color-button-accent-text);
      border-color: transparent;
    }
    :deep(.PersonalAccountForm button:not(.SwitchCard__wrap):not(.AccountGameLinks__info):disabled),
    :deep(.PersonalNotificationForm button:not(.SwitchCard__wrap):disabled){ opacity: .5; }
    // Переключатели в разделах выглядят так же, как SwitchCard во вкладке «Визуальные эффекты», а не как кнопки страницы.
    :deep(.PersonalNotificationForm .SwitchCard__wrap){
      padding: 10px;
      border: 0;
      border-radius: 0;
      background-color: var(--color-switcher-card);
      color: inherit;
      font-size: inherit;
      font-weight: inherit;
    }
    :deep(.PersonalNotificationForm .SwitchCard__wrap:hover:not(:disabled)){
      transition: 0s;
      background-color: var(--color-button-hover);
    }
    :deep(.PersonalNotificationForm .SwitchCard__row),
    :deep(.PersonalNotificationForm__row){ margin-bottom: 0; }
    :deep(.PersonalNotificationForm fieldset){ gap: 10px; }
    :deep(.PersonalAccountForm__actions > span),
    :deep(.PersonalNotificationForm__actions > span){ margin-right: auto; }
    :deep(.FluentButton){
      padding: 8px 14px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      width: auto;
      border: 1px solid transparent;
      background: var(--color-button-accent) !important;
      color: var(--color-button-accent-text) !important;
      cursor: pointer;
    }
    :deep(.FluentButton i){ margin-right: 6px; color: inherit; }
    :deep(.ContentBlock__nav:not(.no_block)){
      gap: 6px;
      margin: 0 0 10px;
      padding: 0;
      flex-wrap: wrap;
      display: flex;
      background: none;
    }
    :deep(.WideColumn__line h1){ font-size: 15px; }

    // Поля: подпись над полем, группы с единым отступом.
    :deep(.ContentBlock__body){ gap: 18px; }
    :deep(.WideColumn__line){
      gap: 6px;
      display: flex;
      flex-direction: column;
      align-items: stretch;
    }
    :deep(.WideColumn_label){
      margin: 0;
      font-size: 12px;
      font-weight: 600;
      color: var(--color-text-selected);
    }
    :deep(.WideColumn){
      gap: 12px;
      display: flex;
      flex-direction: column;
    }
    :deep(.WideColumn__wrap){
      gap: 12px;
      width: 100%;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      align-items: start;
    }
    // Строки с цветами: подпись слева, ряд кружков справа.
    :deep(.WideColumn__line.flex_row){
      gap: 12px;
      flex-direction: row;
      align-items: center;
    }
    :deep(.WideColumn__line.flex_row .WideColumn_label){ flex: 0 0 110px; width: 110px; }
    :deep(.WideColumn__line.flex_row .WideColumn_rows){ flex: 1 1 auto; }
    :deep(.WideColumn_row){ width: 100%; min-width: 0; display: flex; }
    :deep(.bcomp_color_panel){
      gap: 8px;
      width: 100%;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: flex-start;
    }
    :deep(.bcomp_color_ipanel),
    :deep(.vc-color-wrap){
      width: 28px !important;
      height: 28px !important;
      flex: none;
      margin: 0 !important;
    }
    :deep(.bcomp_color_icon){ width: 100%; height: 100%; }
    // Превью баннера и чата: по ширине контейнера, одинаковое скругление и отступы.
    :deep(.pc_block_rust){
      width: 100%;
      max-width: none;
      margin: 8px 0;
      border-radius: 12px;
      overflow: hidden;
    }
    // Красная рамка только у тронутых полей.
    :deep(.FlexInput.error:not([data-touched])){ border-color: var(--color-input-border); }
    :deep(.multiselect.error:not([data-touched])){ border-color: var(--color-input-border); }
  }

  // Вся строка переключателя кликабельна и реагирует на наведение, как строки в «Визуальных эффектах».
  :deep(.SwitchCard){ min-width: 0; }

  // Селекты получают тот же hover/focus, что и поля ввода.
  :deep(.multiselect){
    transition: background-color .2s ease, border-color .2s ease;

    &:hover{
      transition: 0s;
      background-color: var(--color-input-hover);
    }

    &:focus-within{
      border-color: var(--color-text-primary);
    }
  }

  :deep(.SwitchCard__wrap){
    cursor: pointer;
    transition: .2s;

    &:hover:not(:disabled),
    &:focus-visible:not(:disabled){
      transition: 0s;
      background-color: var(--color-button-hover);
    }

    &:focus-visible{
      outline: 2px solid var(--color-accent);
      outline-offset: -2px;
    }

    &:disabled{ cursor: default; }
  }

  &__kicker{
    margin: 0 0 6px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: .06em;
    text-transform: uppercase;
    color: var(--color-text-selected);
  }

  &__keygroup{
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  &__keyrow{
    gap: 12px;
    padding: 10px;
    border-radius: 8px;
    background-color: var(--color-switcher-card);
    transition: .2s;
    display: flex;
    align-items: center;
    justify-content: space-between;

    &:hover{
      transition: 0s;
      background-color: var(--color-button-hover);
    }

    &.is-recording{
      outline: 2px solid var(--color-accent);
      outline-offset: -2px;
    }
  }

  &__keymeta{
    gap: 3px;
    min-width: 0;
    display: flex;
    flex-direction: column;

    b{
      font-size: 13px;
      font-weight: 600;
      color: var(--color-text);
    }

    > span{
      font-size: 12px;
      line-height: 1.3;
      text-wrap: balance;
      color: var(--color-text-selected);
    }
  }

  &__badge--new{
    margin-left: 8px;
    padding: 2px 6px;
    font-size: 10px;
  }

  &__keyerror{
    color: var(--color-error) !important;
  }

  &__keyctl{
    gap: 6px;
    flex: none;
    display: flex;
    align-items: center;
  }

  &__combo{
    gap: 4px;
    display: inline-flex;
    align-items: center;

    kbd{
      min-width: 22px;
      padding: 3px 7px;
      border-radius: 6px;
      border: 1px solid var(--color-block-border);
      border-bottom-width: 2px;
      background: var(--color-block);
      color: var(--color-text);
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      text-align: center;
    }
  }

  &__unbound,
  &__recording{
    font-size: 12px;
    color: var(--color-text-selected);
  }

  &__recording{ color: var(--color-accent); }

  &__keybtn{
    padding: 5px 10px;
    border: 1px solid var(--color-block-border);
    border-radius: 8px;
    background: var(--color-button);
    color: var(--color-text);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: .2s;

    &--edit{ border-color: transparent; }

    &:hover{
      transition: 0s;
      background: var(--color-button-hover);
    }

    &:focus-visible{
      outline: 2px solid var(--color-accent);
      outline-offset: 1px;
    }
  }

  &__keyhint,
  &__empty{
    margin: 0;
    font-size: 12px;
    text-wrap: balance;
    color: var(--color-text-selected);
  }

  &__keyfoot{
    display: flex;
    justify-content: flex-end;
  }

  &__links{
    gap: 8px;
    display: flex;
    flex-direction: column;
  }

  &__link{
    gap: 12px;
    width: 100%;
    padding: 10px 12px;
    border: 1px solid var(--color-block-border);
    border-radius: 10px;
    background: var(--color-bg);
    color: var(--color-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: .2s;
    display: flex;
    align-items: center;

    &:hover{
      transition: 0s;
      background: var(--color-button-hover);
    }

    &:active{
      scale: 0.99;
    }
  }

  &__link-icon{
    flex: 0 0 32px;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    background: var(--color-button);
    color: var(--color-text-primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  &__link-title{
    flex: 1;
    font-size: 14px;
    font-weight: 600;
  }

  &__link-arrow{
    color: var(--color-text-selected);
    font-size: 12px;
  }

  &__actions{
    gap: 10px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
  }
}

// Телефон: почти fullscreen bottom-sheet, крупные зоны касания, push-анимация разделов.
@media (width <= 640px) {
  .SettingsModal{
    align-self: flex-end;
    max-height: 100dvh;
    padding: 14px 14px calc(12px + env(safe-area-inset-bottom, 0px));
    border-radius: 16px 16px 0 0;
    border-bottom: 0;

    &.is-wide{
      max-width: 100%;
      height: min(100dvh, 100%);
    }
  }

  .SettingsModal :deep(.SwitchCard__wrap){ min-height: 48px; }

  .SettingsModal__back{
    min-height: 40px;
    padding: 8px 14px 8px 10px;
    font-size: 14px;
  }

  .SettingsModal__bar-title{ font-size: 15px; }

  .SettingsModal__link{ min-height: 52px; }

  .SettingsModal__pane.is-hidden{ transform: translateX(-30%); }
  .SettingsModal__pane.is-after.is-hidden{ transform: translateX(100%); }

  .SettingsModal__actions{
    flex-wrap: nowrap;

    .PanelModalButton{ flex: 1 1 0; min-height: 44px; }
  }

  .SettingsModal__embed{
    :deep(.FlexInput),
    :deep(.multiselect){
      min-height: 44px;
      font-size: 16px;
    }
    :deep(.WideColumn__line.flex_row){
      flex-direction: column;
      align-items: stretch;

      .WideColumn_label{ flex: none; width: auto; }
    }
    :deep(.PersonalAccountForm__actions),
    :deep(.PersonalNotificationForm__actions),
    :deep(.ContentBlock__nav.no_block){
      flex-direction: column-reverse;
      align-items: stretch;

      button, .FluentButton{ width: 100%; min-height: 44px; justify-content: center; }
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .SettingsModal, .SettingsModal__pane{ transition: none !important; }
}

.SettingsModal__record-options {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
</style>
