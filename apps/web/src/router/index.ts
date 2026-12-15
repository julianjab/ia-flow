import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { historySettled } from '@/composables/useBackClose'
import { hasChosenServer } from '@/features/servers/selection'
import AppFailuresView from '@/views/AppFailuresView.vue'
import AppLibraryView from '@/views/AppLibraryView.vue'
import AppLoginView from '@/views/AppLoginView.vue'
import AppOrgsView from '@/views/AppOrgsView.vue'
import AppRulesView from '@/views/AppRulesView.vue'
import AppRuleView from '@/views/AppRuleView.vue'
import AppScopesView from '@/views/AppScopesView.vue'
import AppShell from '@/views/AppShell.vue'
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
      // La App de configuración (docs/design/app-config/SPEC.md). `/config`, la config cargada de
      // sólo lectura, se retiró al llegar la App: lleva a configurar.
      { path: 'configurar', name: 'app-orgs', component: AppOrgsView },
      // La vuelta del OAuth de la App: la Callback URL de la GitHub App apunta acá (T237).
      { path: 'configurar/entrar', name: 'app-login', component: AppLoginView },
      { path: 'configurar/:inst(\\d+)', name: 'app-scopes', component: AppScopesView },
      {
        path: 'configurar/:inst(\\d+)/:kind(repo|project)/:scope',
        name: 'app-rules',
        component: AppRulesView,
      },
      {
        path: 'configurar/:inst(\\d+)/:kind(repo|project)/:scope/reglas/:flow',
        name: 'app-rule',
        component: AppRuleView,
      },
      {
        path: 'configurar/:inst(\\d+)/:kind(repo|project)/:scope/reglas/:flow/paso/:step(\\d+)',
        name: 'app-step',
        component: AppRuleView,
      },
      {
        path: 'configurar/:inst(\\d+)/:kind(repo|project)/:scope/fallas',
        name: 'app-failures',
        component: AppFailuresView,
      },
      {
        path: 'configurar/:inst(\\d+)/:kind(repo|project)/:scope/biblioteca',
        name: 'app-library',
        component: AppLibraryView,
      },
      { path: 'config', redirect: { name: 'app-orgs' } },
      { path: 'webhooks', name: 'webhooks', component: WebhooksView },
      { path: 'estado', name: 'health', component: RunnerHealthView },
      { path: 'estado/logs', name: 'logs', component: RunnerLogsView },
    ],
  },

  // Cualquier ruta de la web vieja (dashboard, projects, general…) cae en la bandeja.
  { path: '/:rest(.*)*', redirect: '/' },
]

/** Las rutas de la App de configuración. */
const isAppPath = (path: string) => path === '/configurar' || path.startsWith('/configurar/')

const router = createRouter({
  history: createWebHistory(),
  routes,
})

/**
 * Sin server elegido no hay nada que mostrar: todo va a la pantalla de servers.
 * `/servers` queda afuera del corte por lo obvio: es de donde se sale. La App de configuración
 * (`/configurar…`) también: habla con el runner de esta web y la persona entra con su login de
 * GitHub, sin el token de operador que pide elegir un runner.
 */
router.beforeEach(async (to) => {
  // Cerrar un overlay y navegar en el mismo toque (una tarea del asistente desde otra pantalla):
  // primero se consume la entrada del overlay, después se empuja la ruta (ver useBackClose).
  await historySettled()
  if (to.path === '/servers' || isAppPath(to.path)) return true
  return hasChosenServer() ? true : '/servers'
})

export default router
