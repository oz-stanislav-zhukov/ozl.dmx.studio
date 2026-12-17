import config from '@/config.js'
import state from '@/state.js'
import user from '@/userdata.js'
import Language from '$MODULES/Language.js'
import Storage from '$MODULES/Storage.js'
import Effects from '$MODULES/Effects.js'
import Func from '$MODULES/Functions.js'
import Debug from '$MODULES/Debug.js'
import User from '$MODULES/User.js'
import Api from '$MODULES/Api.js'

export default {
  name: 'PageController',
  initialize(){
    if(config.debug.enabled) Debug.log('Engine', 'Page Controller ready to work');
    
    if(!User.isLogined()){
      let theme = Storage.Get('theme');
      if(theme != null) this.LoadTheme(theme);
    }

    if(user.authed) this.user_settings(); 
    else state.$event.on("user-loaded", () => { this.user_settings(); });
    
    state.is_loading = false;
    if(!config.GetSettings('wait_full_preparing')) state.is_preparing = false;
  },
  update(){
    this.SetTitle(state.page_state.title);
  },
  user_settings(){
    this.LoadTheme(this.GetThemeName(user.settings.theme));
  },
  /**
   * Theme
   */
  LoadTheme(name = 'light'){
    if(document.getElementById('themeStyle')) document.getElementById('themeStyle').remove();
    
    var link  = document.createElement('link');
    link.id   = 'themeStyle';
    link.rel  = 'stylesheet';
    link.type = 'text/css';
    link.href = `/engine/assets/css/themes/${name}.css`;
    link.media = 'all';
    document.getElementsByTagName('head')[0].appendChild(link);
    
    state.user_settings.theme = name;
    if(user.authed) user.settings.theme = this.GetThemeID(name);
    Storage.Set('theme', name);
  },
  ChangeTheme(){
    this.SetTheme(state.user_settings.theme == 'light' ? 'dark' : 'light');
    user.settings.theme = this.GetThemeID(state.user_settings.theme);
    Storage.Set('theme', state.user_settings.theme);
    return state.user_settings.theme;
  },
  GetThemeName(id){
    switch(id){
      case 0:
        return 'light';
      case 1:
        return 'dark';
    }
  },
  GetThemeID(name){
    switch(name){
      case 'light':
        return 0;
      case 'dark':
        return 1;
    }
  },
  async SetTheme(name){
    if(typeof name === 'number') name = this.GetThemeName(name);
    this.LoadTheme(name);
    if(user.authed) await Api.pQuery("front.setTheme", { theme: user.settings.theme });
  },
  /**
   * Page
   */
  SetTitle(title = null){
    if(!title) title = state.$route.name;
    if(typeof(title) == "undefined") return;

    const name = Language.$i18n.messages[Language.$i18n.locale].header.titles[title];
    const math = typeof(name) != "undefined" && name !== null;

    document.querySelector("link[rel~='icon']").href = state.page_state.icon;

    document.title = math ? name : title;
    state.page_state.title = title;
    if(config.debug.page_state) Debug.log('Engine', `Set title: ${document.title} [${typeof(name)}, ${title}, ${name}, ${math}]`);
  },
  SetIcon(icon = null){
    if(!icon) icon = `/engine/assets/ico/${process.send.APP}/logo.png`;
    state.page_state.icon = icon;
    document.querySelector("link[rel~='icon']").href = icon;
    if(config.debug.page_state) Debug.log('Engine', `Set icon: ${icon}]`);
  },
  SetFullHeightPage(is_full = true){
    state.page_state.height_full = is_full;
  },
  SetHeaderVisibility(visible = true){
    state.page_state.header.active = visible;
  },
  SetNavigationVisibility(visible = true){
    state.app.show_nav = visible;
  },
  SetFooterVisibility(visible = true){
    state.page_state.footer.active = visible;
  },
  SetPageUrl(url, use_history_state = true){
    history.replaceState(use_history_state ? history.state : null, null, url);
    if(config.debug.page_state) Debug.log('Engine', `History reconfigured for ${url}`);
  },
  SetSettings(page = 'None', title = null, icon = null, header = true, footer = false){
    if(title) this.SetTitle(title);
    if(icon) this.SetIcon(icon);

    state.page_state.active = page;
    state.page_state.header.active = header;
    state.page_state.footer.active = footer;

    if(config.debug.page_state) Debug.log('Engine', `Application reconfigured for ${state.page_state.active} page`);
  },
  Mounted(){
    if(state.user_settings.language != Language.$i18n.locale) Language.setLanguage(state.user_settings.language);
    if(config.debug.page_state) Debug.log('Engine', `Page ${state.page_state.active} Mounted`);
    Effects.ReDraw();
  },
  SubMounted(){
    setTimeout(() => { state.is_loading = false; }, 300);
    window.scrollTo(0,0);
    Effects.ReDraw();
  },
  Unmounted(){
    if(config.debug.page_state) Debug.log('Engine', `Page ${state.page_state.active} Unmounted`);
  },
  GoTo(name, to){
    let href = state.page_state.last_paths[name];
    if(href === undefined || href == state.$router.currentRoute.fullPath) return state.$router.push(to);
    state.$router.push(href);
  },
  ScrollTop(id = 'AppContent', y = 0){
    const container = document.getElementById(id);
    if(container) container.scroll({ top: y, behavior: 'smooth' });
  },
  /**
   * Query
   */
  SetQuery(name, value = null, my_query = null){
    let query;
    if(my_query != null) query = Object.assign({}, my_query);
    else query = Object.assign({}, state.$route.query);

    if(config.debug.page_state) Debug.log('Engine', `Set query: ${document.title} [${name}, ${query[name]} => ${value}]`);

    if(value) query[name] = value;
    else delete query[name];
    state.$router.replace({ query });
  },
  SetMultiQuery(data, my_query = null){
    let query;
    if(my_query != null) query = Object.assign({}, my_query);
    else query = Object.assign({}, state.$route.query);

    if(config.debug.page_state) Debug.log('Engine', `Set multi query: ${document.title} [${JSON.stringify(query)} => ${JSON.stringify(data)}]`);

    Object.keys(data).forEach(name => {
      if(data[name]) query[name] = data[name];
      else delete query[name];
    });

    state.$router.replace({ query });
  },
  /**
   * Service
   */
  SetActiveService(service = null){
    if(service) state.site.service.active = service;
    else this.CloseService();
  },
  OpenService(name, ico = '', hide_menu = false, back = '', links = []){
    state.site.service = {
      active: true,
      hide_menu: hide_menu,
      ico: ico,
      name: name,
      back: back,
      links: links,
    };
  },
  CloseService(){
    state.site.service = {
      active: false,
      hide_menu: false,
      ico: '',
      name: '',
      back: null,
      links: [],
    };
  },
  /**
   * Modal
   */
  ToggleModal(modal_id){
    if(!Object.hasOwn(state.app.modal.blocked, modal_id) && state.app.modal.id != modal_id) state.app.modal.id = modal_id;
    else this.CloseModal(modal_id);
  },
  async OpenModal(modal_id, query = null, esc = true){
    const modal = state.app.modals.find(r => r.id === modal_id);
    const query_modal = state.app.query_modals.find(r => r.id === modal_id);
    if(!modal && query_modal){
      if(config.debug.modal_log) Debug.log('Modal', `Load modal: ${modal_id}`);
      state.is_loading = true;
      state.app.modals.push(query_modal);
      await Func.Sleep(10);
      setTimeout(() => { state.is_loading = false; }, 200);
    }

    const currentId = state.app.modal.id;
    if(currentId && currentId !== modal_id){
      state.app.modal.stack.push({
        id: currentId,
        query: { ...state.app.modal.query }
      });
    }

    state.app.modal.query = { esc };
    if(query) Object.assign(state.app.modal.query, query);
    if(!Object.hasOwn(state.app.modal.blocked, modal_id)) state.app.modal.id = modal_id;
  },
  CloseModal(modal_id){
    state.app.modal.blocked[modal_id] = true;
    const prev = state.app.modal.stack.pop();
    if(prev?.id){
      state.app.modal.id = prev.id;
      state.app.modal.query = { ...(prev.query || {}) };
    } else {
      state.app.modal.id = '';
      state.app.modal.query = {};
    }
    setTimeout(() => { delete state.app.modal.blocked[modal_id]; }, 100);
  },
  CloseAllModals(){
    state.app.modal.id = '';
    state.app.modal.blocked = {};
    state.app.modal.query = {};
    state.app.modal.stack = [];
  },
  /**
   * Context
   */
  ToggleContext(ctx_id){
    if(!Object.hasOwn(state.app.context.blocked, ctx_id) && state.app.context.id != ctx_id) state.app.context.id = ctx_id;
    else this.CloseContext(ctx_id);
  },
  OpenContext(ctx_id, x, y, query = null){
    if(query) Object.assign(state.app.context.query, query);
    if(Object.hasOwn(state.app.context.blocked, ctx_id)) return;
    state.app.context.id = ctx_id;
    state.app.context.position = [x, y];
  },
  CloseContext(ctx_id){
    this.CloseAllContext();
    state.app.context.blocked[ctx_id] = true;
    setTimeout(() => { delete state.app.context.blocked[ctx_id]; }, 200);
  },
  CloseAllContext(){
    state.app.context = {
      id: '',
      query: {},
      blocked: {},
      position: [0, 0]
    }
  },
}
