import { createRouter, createWebHistory } from 'vue-router'
import ConfigCallbackView from '@/views/config/ConfigCallbackView.vue'
import ConfigFlowsView from '@/views/config/ConfigFlowsView.vue'
import ConfigFlowView from '@/views/config/ConfigFlowView.vue'
import ConfigHomeView from '@/views/config/ConfigHomeView.vue'

/**
 * Las rutas de la página de config de la GitHub App (el build de Pages, `VITE_CONFIG_APP=1`).
 * `flows` y `flow` se llaman igual que en la bandeja: la lista y el editor de flujos navegan por
 * nombre, y acá heredan el `installation` de la ruta actual.
 */
export default createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', name: 'home', component: ConfigHomeView },
    { path: '/auth/callback', name: 'callback', component: ConfigCallbackView },
    { path: '/o/:installation', name: 'flows', component: ConfigFlowsView, props: true },
    { path: '/o/:installation/flujos/:id', name: 'flow', component: ConfigFlowView, props: true },
    { path: '/:rest(.*)*', redirect: '/' },
  ],
})
