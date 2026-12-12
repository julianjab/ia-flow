import { consoleSink, setLogSinks } from '@ia-flow/telemetry'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { restoreSelectedServer } from '@/features/servers/selection'
import App from './App.vue'
import router from './router'
import './styles/theme.css'

// Los logs de la web (`createLogger` de @ia-flow/telemetry) van a la consola del navegador: sin
// SDK de OpenTelemetry, el sink por defecto no los muestra en ningún lado.
setLogSinks([consoleSink({ level: 'warn' })])

// El build de Pages (`VITE_CONFIG_APP=1`) es la página de config de la GitHub App, no la bandeja
// de un runner: no elige server ni registra la PWA.
if (import.meta.env.VITE_CONFIG_APP === '1') {
  void import('./configApp').then(({ mountConfigApp }) => mountConfigApp())
} else {
  mountInbox()
}

function mountInbox() {
  // Antes de montar: restaura contra qué server mirar Y con qué token. Sin esto
  // el primer fetch de cada store saldría al server proxeado, y sin credencial.
  //
  // El token ya NO sale de `VITE_IA_FLOW_API_TOKEN`. Esa variable la horneaba
  // Vite en el bundle —uno solo para todos los servers, y congelado adentro del
  // .dmg publicado— y se aplicaba como `axios.defaults.headers.common`, que se
  // mergea en TODA request: el token del server salía también hacia cada host
  // que la pantalla de servers sondea. Ahora vive por server y lo aplica un
  // interceptor acotado por origen (features/servers/selection.ts).
  restoreSelectedServer()

  const app = createApp(App)
  app.use(createPinia())
  app.use(router)
  app.mount('#app')

  // La PWA (instalable en el teléfono): sólo el build servido por http(s), no `vite dev` ni el .dmg de escritorio.
  if (
    import.meta.env.PROD &&
    'serviceWorker' in navigator &&
    location.protocol.startsWith('http')
  ) {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  }
}
