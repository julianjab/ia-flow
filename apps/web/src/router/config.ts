import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { flowsEnabled } from '@/composables/flags'
import ConfigCallbackView from '@/views/config/ConfigCallbackView.vue'
import ConfigCanvasListView from '@/views/config/ConfigCanvasListView.vue'
import ConfigCanvasView from '@/views/config/ConfigCanvasView.vue'
import ConfigCompositeView from '@/views/config/ConfigCompositeView.vue'
import ConfigConditionView from '@/views/config/ConfigConditionView.vue'
import ConfigDevFlowView from '@/views/config/ConfigDevFlowView.vue'
import ConfigFlowsView from '@/views/config/ConfigFlowsView.vue'
import ConfigFlowView from '@/views/config/ConfigFlowView.vue'
import ConfigHomeView from '@/views/config/ConfigHomeView.vue'
import ConfigSourcesView from '@/views/config/ConfigSourcesView.vue'

/**
 * Las rutas de la página de config de la GitHub App (el build de Pages, `VITE_CONFIG_APP=1`).
 * `/o/:installation` lleva a los eventos (el lienzo); con `VITE_FLOWS=1`, a los flujos, que se
 * llaman igual que en la bandeja (`flows`, `flow`): la lista y el editor navegan por nombre y acá
 * heredan el `installation` de la ruta actual.
 */
export function configRoutes(): RouteRecordRaw[] {
  const flows = flowsEnabled()
  return [
    { path: '/', name: 'home', component: ConfigHomeView },
    { path: '/auth/callback', name: 'callback', component: ConfigCallbackView },
    {
      path: '/o/:installation',
      name: 'installation',
      redirect: (to) => ({ name: flows ? 'flows' : 'canvas', params: to.params }),
    },
    {
      path: '/o/:installation/eventos',
      name: 'canvas',
      component: ConfigCanvasListView,
      props: true,
    },
    {
      path: '/o/:installation/fuentes',
      name: 'sources',
      component: ConfigSourcesView,
      props: true,
    },
    {
      path: '/o/:installation/desarrollo',
      name: 'dev-flow',
      component: ConfigDevFlowView,
      props: true,
    },
    {
      path: '/o/:installation/eventos/:id',
      name: 'canvas-pipeline',
      component: ConfigCanvasView,
      props: true,
    },
    {
      path: '/o/:installation/condiciones/:id',
      name: 'canvas-condition',
      component: ConfigConditionView,
      props: true,
    },
    {
      path: '/o/:installation/acciones/:id',
      name: 'canvas-composite',
      component: ConfigCompositeView,
      props: true,
    },
    ...(flows
      ? [
          {
            path: '/o/:installation/flujos',
            name: 'flows',
            component: ConfigFlowsView,
            props: true,
          },
          {
            path: '/o/:installation/flujos/:id',
            name: 'flow',
            component: ConfigFlowView,
            props: true,
          },
        ]
      : []),
    { path: '/:rest(.*)*', redirect: '/' },
  ]
}

export default createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: configRoutes(),
})
