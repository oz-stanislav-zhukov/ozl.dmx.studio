import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { directive } from 'vue-tippy'
import 'bootstrap-icons/font/bootstrap-icons.css'
import App from './App.vue'
import { i18n } from './i18n'
import { vUIInteraction } from './shared/ui/interactions'
import './styles/main.scss'

const app = createApp(App)
app.use(createPinia())
app.use(i18n)
app.directive('tippy', directive)
// Opt-in hover/press feedback. Enabled per element via v-ui-interaction and
// globally gated by data-ui-ripple (appearance.materialClick) + data-ui-motion.
app.directive('ui-interaction', vUIInteraction)
app.mount('#app')
