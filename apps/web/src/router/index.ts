import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { flowsEnabled } from '@/composables/flags'
import { historySettled } from '@/composables/useBackClose'
import { hasChosenServer } from '@/features/servers/selection'
import AppShell from '@/views/AppShell.vue'
import ConfigView from '@/views/ConfigView.vue'
import FlowsView from '@/views/FlowsView.vue'
import FlowView from '@/views/FlowView.vue'
import GithubSearchView from '@/views/GithubSearchView.vue'
import ImprovementsView from '@/views/ImprovementsView.vue'
import ImprovementView from '@/views/ImprovementView.vue'
import InboxView from '@/views/InboxView.vue'
import NextView from '@/views/NextView.vue'
import RunnerHealthView from '@/views/RunnerHealthView.vue'
import RunnerLogsView from '@/views/RunnerLogsView.vue'
import RunningView from '@/views/RunningView.vue'
import ServerPickerView from '@/views/ServerPickerView.vue'
import WebhooksView from '@/views/WebhooksView.vue'

const routes: RouteRecordRaw[] = [
  // Fuera de AppShell a propósito: elegir server pasa ANTES de entrar a la
  // app, así que no lleva barra ni stores de un server que todavía no elegiste.
  { path: '/servers', name: 'servers', component: ServerPickerView },

  {
    path: '/',
    component: AppShell,
    children: [
      // Las tres vistas de la bandeja (v5): «Para mí» es la home.
      { path: '', name: 'inbox', component: InboxView },
      { path: 'en-curso', name: 'running', component: RunningView },
      { path: 'proximo', name: 'next', component: NextView },
      // Buscar en GitHub: toda la organización, sin salir de la app (lo del board abre su detalle).
      { path: 'buscar', name: 'github-search', component: GithubSearchView },
      { path: 'mejoras', name: 'improvements', component: ImprovementsView },
      { path: 'mejoras/:id', name: 'improvement', component: ImprovementView, props: true },
      // Los flujos: qué agente corre en cada columna, editable sin YAML (`nuevo` crea uno). Detrás
      // de `VITE_FLOWS=1`: sin la bandera, `/flujos` cae en la bandeja.
      ...(flowsEnabled()
        ? [
            { path: 'flujos', name: 'flows', component: FlowsView },
            { path: 'flujos/:id', name: 'flow', component: FlowView, props: true },
          ]
        : []),
      { path: 'config', name: 'config', component: ConfigView },
      { path: 'webhooks', name: 'webhooks', component: WebhooksView },
      { path: 'estado', name: 'health', component: RunnerHealthView },
      { path: 'estado/logs', name: 'logs', component: RunnerLogsView },
    ],
  },

  // Cualquier ruta de la web vieja (dashboard, projects, general…) cae en la bandeja.
  { path: '/:rest(.*)*', redirect: '/' },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

/**
 * Sin server elegido no hay nada que mostrar: todo va a la pantalla de servers.
 * `/servers` queda afuera del corte por lo obvio: es de donde se sale.
 */
router.beforeEach(async (to) => {
  // Cerrar un overlay y navegar en el mismo toque (una tarea del asistente desde otra pantalla):
  // primero se consume la entrada del overlay, después se empuja la ruta (ver useBackClose).
  await historySettled()
  if (to.path === '/servers') return true
  return hasChosenServer() ? true : '/servers'
})

export default router
