import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { runnerUrl, setRunnerUrl, takeRunnerFromQuery } from '@/features/app-session/runner'
import { attachSession } from '@/features/app-session/session'
import configRouter from './router/config'
import './styles/iaf.css'
import ConfigApp from './views/config/ConfigApp.vue'

/** La página de config de la GitHub App: habla con el backend de la App —el del build
 *  (`VITE_APP_API`) o el que se eligió en este navegador (T82)— con el login de GitHub de quien
 *  entra, no con el token de un runner. */
export function mountConfigApp(): void {
  takeRunnerFromQuery()
  setRunnerUrl(runnerUrl())
  attachSession()
  createApp(ConfigApp).use(createPinia()).use(configRouter).mount('#app')
}
