<template>
  <div class="AppNavigation" :class="{'blur': $state.app.ui.blur, 'active': $state.app.active_nav, 'hide': !$state.app.show_nav || $state.app.context.id, 'seload': $state.is_loading || $state.api_loading}">
    <div class="NavHeader">
      <router-link @click="CloseMenu" :to="home" class="NavLogo">
        <img :src="icon ?? getIcon" :style="getIconStyle">
      </router-link>
    </div>
    <div class="NavContent" ref="NavContent" :class="[getContentClasses]">
      <div v-if="!isMobile" @click="ToggleActive" v-tippy="Tip($t('general.menu'))" class="NavButton" :class="[getEffectClasses]">
        <i class="bi bi-three-dots"></i>
        <p>{{ $t('general.menu') }}</p>
      </div>
      
      <template v-if="!$user.authed">
        <router-link @click="Close" to="/app/login" v-tippy="Tip($t('connect.login'))" class="NavButton" :class="[getEffectClasses]">
          <i class="bi bi-box-arrow-in-right"></i>
          <p>{{ $t('connect.login') }}</p>
        </router-link>
        <a @click="Close" :href="`${$Func.GetLink('connect')}/reg`" target="_blank" v-tippy="Tip($t('connect.register'))" class="NavButton" :class="[getEffectClasses]">
          <i class="bi bi-person-plus"></i>
          <p>{{ $t('connect.register') }}</p>
        </a>
      </template>
      
      <div v-if="isPanel" class="NavWrapper">
        <a v-for="server in servers_menu"
          :key="`nav_server#${server.server_id}`"
          @click="ToServer(server)"
          v-tippy="Tip(server.name)"
          class="NavButton ibig"
          :class="[getEffectClasses]"
          :style="server.style"
        >
          <AvatarImage class="NavButton__image" kind="server" :src="server.avatar || ''" />
          <p>{{ server.name }}</p>
        </a>
      </div>

      <template v-if="$route.name != 'panel1'">
        <template v-for="(b, i) in getMenu" :key="`nav_button#${i}`">
          <template v-if="((!b.hide_unauth && !$user.authed) || $user.authed) && (!b.admin_rank || (b.admin_rank && $user.account_security.admin_rank >= b.admin_rank))">
            <template v-if="!b.is_hidden && (!b.is_dev || (b.is_dev && $config.GetSettings('show_dev_button')))">
              <template v-if="(!b.is_mobile || (b.is_mobile && isMobile)) && (!b.hide_mobile || (b.hide_mobile && !isMobile))">
                <template v-if="b.server_active == undefined || (b.server_active && ($state.ozprotect.selected.project_id != 0 && $state.ozprotect.selected.server_id != 0) || (!b.server_active && ($state.ozprotect.selected.project_id == 0)))">
                  <template v-if="(!b.owner || (b.owner && $Func.isOwner()))">
                    <template v-if="(!b.owner_or_admin || (b.owner_or_admin && $Func.isOwnerOrAdmin())) && (!b.dostup || (b.dostup && $Func.getDostupActive(b.dostup[0], b.dostup[1])))">
                      <div v-if="b.type == 'flex_grow'" class="NavFlexGrow"></div>
                      <router-link @click="Close" v-if="b.route" :to="b.route" v-tippy="Tip(b.name ? $t(b.name) : $t(`header.menus.${b.t_name}`))" class="NavButton" :class="[getEffectClasses]">
                        <i v-if="b.ico" :class="b.ico"></i>
                        <img v-else-if="b.image" class="NavButton__image" :src="b.image" alt="">
                        <p v-if="b.name">{{ $t(b.name) }}</p>
                        <p v-else-if="b.t_name">{{ $t(`header.menus.${b.t_name}`) }}</p>
                      </router-link>
                      <a v-else-if="b.toref" @click="Close" :href="b.toref" v-tippy="Tip(b.name ? $t(b.name) : $t(`header.menus.${b.t_name}`))" class="NavButton" :class="[getEffectClasses]">
                        <i v-if="b.ico" :class="b.ico"></i>
                        <img v-else-if="b.image" class="NavButton__image" :src="b.image" alt="">
                        <p v-if="b.name">{{ $t(b.name) }}</p>
                        <p v-else-if="b.t_name">{{ $t(`header.menus.${b.t_name}`) }}</p>
                      </a>
                      <a v-else-if="b.href" @click="Close" :href="b.href" target="_blank" v-tippy="Tip(b.name ? $t(b.name) : $t(`header.menus.${b.t_name}`))" class="NavButton" :class="[getEffectClasses]">
                        <i v-if="b.ico" :class="b.ico"></i>
                        <img v-else-if="b.image" class="NavButton__image" :src="b.image" alt="">
                        <p v-if="b.name">{{ $t(b.name) }}</p>
                        <p v-else-if="b.t_name">{{ $t(`header.menus.${b.t_name}`) }}</p>
                      </a>
                      <a v-else-if="b.event" :href="b.event_href" @click.prevent="Event(b.event)" v-tippy="Tip(b.name ? $t(b.name) : $t(`header.menus.${b.t_name}`))" class="NavButton" :class="[getEffectClasses]">
                        <i v-if="b.ico" :class="b.ico"></i>
                        <img v-else-if="b.image" class="NavButton__image" :src="b.image" alt="">
                        <p v-if="b.name">{{ $t(b.name) }}</p>
                        <p v-else-if="b.t_name">{{ $t(`header.menus.${b.t_name}`) }}</p>
                      </a>
                    </template>
                  </template>
                </template>
              </template>
            </template>
          </template>
        </template>
      </template>
        
      <template v-if="!$state.app.active_nav">
        <!-- compact rail: the update button sits above the avatar, under the settings button -->
        <a v-if="$ServiceWorker.ui.available" class="NavButton NavButton--update" :class="{ 'seload': $ServiceWorker.ui.installing }" v-tippy="Tip($t('general.update_available'))" role="button" tabindex="0" :aria-label="$t('general.update_available')" @click="$ServiceWorker.Apply()" @keydown.enter.prevent="$ServiceWorker.Apply()">
          <i class="bi bi-arrow-down-circle-fill"></i>
        </a>
        <router-link class="NavAvatar" to="/profile" v-tippy="Tip($t('general.profile'))">
          <AvatarImage class="TopNavBtn_profileImg" :src="profile_image" :fallback="profile_fallback" />
        </router-link>
      </template>

      <div v-if="isMobile" @click="ToggleActive" class="NavButton" :class="[getEffectClasses]">
        <i class="bi bi-three-dots"></i>
        <p>{{ $t('general.menu') }}</p>
      </div>
    </div>
    <div class="NavFooter">
      <div class="NavButtons">
        <a v-if="$ServiceWorker.ui.available" class="NavButton NavButton--update" :class="{ 'seload': $ServiceWorker.ui.installing }" v-tippy="Tip($t('general.update_available'))" role="button" tabindex="0" :aria-label="$t('general.update_available')" @click="$ServiceWorker.Apply()" @keydown.enter.prevent="$ServiceWorker.Apply()">
          <i class="bi bi-arrow-down-circle-fill"></i>
        </a>
        <router-link class="NavAvatar" to="/profile" @click="ToggleUserMenu">
          <AvatarImage :src="profile_image" :fallback="profile_fallback" />
        </router-link>
        <a @click="$Page.OpenModal('languages'); CloseMenu()" class="NavButton">
          <i class="bi bi-translate"></i>
        </a>
        <a @click="$Page.ChangeTheme(); CloseMenu()" class="NavButton">
          <i class="bi bi-palette"></i>
        </a>
        <a v-if="$config.GetSettings('show_dev_button')" @click="$Page.OpenModal('dev_toggles'); CloseMenu()" class="NavButton">
          <i class="bi bi-code-slash"></i>
        </a>
        <a v-else-if="logUpdaterUrl" :href="logUpdaterUrl" target="_blank" rel="noopener noreferrer" class="NavButton">
          <i class="bi bi-arrow-repeat"></i>
        </a>
        <a v-if="$user.authed" @click="$Page.OpenModal('exit_approve')" class="NavButton">
          <i class="bi bi-box-arrow-right red"></i>
        </a>
      </div>
      <p class="NavCompany">ozProtect Admin <span>{{ $state.ozprotect.programm.ver ? `v${$state.ozprotect.programm.ver}` :  'Web' }}</span></p>
    </div>

    <UpdateToast />

    <Teleport to="body">
      <SlotModal id="exit_approve" :is_panel="false">
        <ApproveModal :title="$t('connect.messages.approve_logout')" :text="$t('connect.messages.approve_logout_text')" @yes="Exit" />
      </SlotModal>
    </Teleport>
  </div>
</template>

<script>
import { isRetiredServiceHost } from '../../modules/ApiEndpoints.mjs'
import AvatarImage from '../general/AvatarImage.vue'
import UpdateToast from './UpdateToast.vue'

export default {
  name: 'AppNavigation',
  props: {
    home: {
      type: String,
      default: '/'
    },
    icon: {
      type: String,
      default: null
    },
    menu_name: {
      type: String,
      default: 'main'
    },
  },
  data(){
    return {
      scroll_width: 0,
      failed_images: [],
      interval: null
    }
  },
  mounted(){
    this.Close();
    this.Tick();

    this.interval = setInterval(() => {
      this.Tick();
    }, 3000);
  },
  methods: {
    // The collapsed rail shows icons only; the label moves to a tooltip until the menu is expanded.
    Tip(content){
      return { content, placement: 'right', delay: [1000, 0], disabled: !!this.$state.app.active_nav };
    },
    ImageAvailable(source){
      if(typeof source !== 'string' || !source.trim() || this.failed_images.includes(source)) return false;
      try{
        const url = new URL(source, window.location.origin);
        return ['http:', 'https:'].includes(url.protocol) && !isRetiredServiceHost(url.hostname);
      } catch { return false; }
    },
    ImageFailed(source){
      if(!this.failed_images.includes(source)) this.failed_images.push(source);
    },
    Tick(){
      if(!this.$refs.NavContent) return '';
      this.scroll_width = this.$refs.NavContent.scrollWidth - this.$refs.NavContent.clientWidth;
    },
    Exit(){
      this.$User.LogOut();
    },
    Close(){
      if(this.$state.page_state.width <= 1500) this.$state.app.active_nav = false;
    },
    Event(e){
      if(e == 'servers') this.$Func.unAuthProject();
      else if(e == 'settings'){
        this.Close();
        this.$Page.OpenModal('SettingsModal');
      }
    },
    ToServer(server){
      const serverId = Number(server?.server_id || server?.id || 0);
      if(!serverId) return;
      if(Number(this.$state?.ozprotect?.selected?.server_id || 0) === serverId) return;

      const projectId = Number(this.$state?.ozprotect?.selected?.project_id || 0);
      if(!projectId){
        this.$router.push('/servers');
        return;
      }

      this.$state.ozprotect.selected.server_id = 0;

      this.$router.push({
        path: '/servers',
        query: {
          project: String(projectId),
          server: String(serverId),
          to: this.$route.href
        }
      });

      this.CloseMenu();
    },
    CloseMenu(){
      setTimeout(() => {
        this.$state.app.active_nav = false;
      }, 100);
    },
    ToggleActive(){
      this.$state.app.active_nav = !this.$state.app.active_nav;
      this.$Storage.Set('active_nav', this.$state.app.active_nav);

      if(this.$state.app.active_nav && this.$state.page_state.width <= 1200) this.$state.app.active_menu = false;
    },
    ToggleUserMenu(){
      if(this.$vm.isMobile()) this.$state.temp.pmenu_active = !this.$state.temp.pmenu_active;
      else {
        this.$state.temp.pmenu_active = false;
        this.$Page.OpenModal('profile_menu');
      }

      this.CloseMenu();
    },
    GetServerColor(server){
      const color = String(server?.color || '').trim();
      return /^#[0-9a-fA-F]{6}$/.test(color) ? color : '';
    },
  },
  computed: {
    profile_image(){ return this.$user.avatar || this.$user.steam?.avaurl || ''; },
    // The SSO avatar can fail to load: show the Steam one then, the placeholder only when that fails too.
    profile_fallback(){
      const steam = this.$user.steam?.avaurl || '';
      return this.$user.avatar && steam !== this.$user.avatar ? steam : '';
    },
    // The launcher archive lived on the retired download host; no new home yet, so the button hides while the domain is empty.
    logUpdaterUrl(){ return this.$Func.JoinLink('download', 'LogUpdater.zip'); },
    isPanel(){
      return this.$route.name == 'panel'; //this.$Panel.isConnected() && 
    },
    getMenu(){
      if(this.isPanel) return this.$config.menus.nav;
      return [...this.$config.menus[this.menu_name], ...this.$config.menus.nav];
    },
    isMobile(){
      return this.$state.page_state.width <= 500 && !this.$state.app.active_nav;
    },
    getEffectClasses(){
      return this.$state.app.ui.fluent && !this.$state.app.active_nav ? 'fluent primary fluent_not_br' : '';
    },
    getContentClasses(){
      return this.isMobile && this.scroll_width <= 0 ? 'mobile_space' : '';
    },
    getIcon(){
      //return this.$state.user_settings.theme == 'dark' ? this.$state.page_state.icon : this.$state.page_state.icon.replace('logo.png', 'logo-light.png');
      return this.$state.page_state.icon.replace('logo.png', 'nav-logo.png');
    },
    getIconStyle(){
      return this.$state.user_settings.theme == 'dark' ? 'filter: grayscale(1) brightness(0.7);' : '';
    },
    servers_menu(){
      const selected = this.$state?.ozprotect?.selected || {};
      const info = selected.info || {};
      const list = Array.isArray(info.servers) ? info.servers : [];
      const projectName = String(info.name || 'Server').trim();
      const fallbackLogo = info.ico || '/engine/assets/img/pirate.gif';

      return list
        .filter((server) => !!server && !server.closed)
        .map((server) => {
          const color = this.GetServerColor(server);
          return {
            id: server.server_id || server.id,
            server_id: server.server_id || server.id,
            name: String(server.name || `${projectName} #${server.server_id || server.id}`),
            avatar: server.ico || fallbackLogo,
            style: color ? { '--nav-server-color': color } : null,
            raw: server
          };
        });
    }
  },
  beforeUnmount(){
    clearInterval(this.interval);
  },
  components: {
    AvatarImage,
    UpdateToast
  }
}
</script>
