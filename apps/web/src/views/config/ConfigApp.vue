<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router';
import { flowsEnabled } from '@/composables/flags';
import LoginGate from '@/features/app-session/LoginGate.vue';
import { useAppSessionStore } from '@/features/app-session/store';

// La página de config de la GitHub App (el build de Pages): la marca, quién entró y la pantalla.
// No es la bandeja del runner: no hay servers, ni asistente, ni webhooks.

const auth = useAppSessionStore();
const router = useRouter();
const route = useRoute();

// Dentro de una organización: sus secciones (con una sola, no hay menú). Los flujos, sólo con
// `VITE_FLOWS=1` (D4).
const installation = computed(() => (typeof route.params.installation === 'string' ? route.params.installation : null));
const CANVAS_ROUTES = ['canvas', 'canvas-pipeline', 'canvas-condition', 'canvas-composite'];
const SECTIONS = [
  { label: 'Eventos', routes: CANVAS_ROUTES, to: 'canvas' },
  ...(flowsEnabled() ? [{ label: 'Flujos', routes: ['flows', 'flow'], to: 'flows' }] : []),
];
const isHere = (routes: string[]) => routes.includes(String(route.name));
// /eventos va con el DS ia-flow (`styles/iaf.css`); el resto de la página, todavía con v5.
const designed = computed(() => isHere(CANVAS_ROUTES));

function logout() {
  auth.logout();
  void router.push({ name: 'home' });
}
</script>

<template>
  <div class="ca" :class="{ iaf: designed }">
    <header class="ca__bar">
      <RouterLink :to="{ name: 'home' }" class="ca__brand">ia-flow</RouterLink>
      <span v-if="auth.session" class="ca__who">
        <span class="mono">@{{ auth.session.login }}</span>
        <button type="button" class="btn btn--ghost" @click="logout">Salir</button>
      </span>
    </header>
    <nav v-if="installation && auth.session && SECTIONS.length > 1" class="ca__nav" aria-label="Secciones">
      <div class="seg ca__seg">
        <RouterLink
          v-for="s in SECTIONS"
          :key="s.to"
          :to="{ name: s.to, params: { installation } }"
          class="seg__btn ca__tab"
          :aria-current="isHere(s.routes) ? 'page' : undefined"
          :data-test="`nav-${s.to}`"
        >
          {{ s.label }}
        </RouterLink>
      </div>
    </nav>
    <main class="ca__main">
      <!-- Una página de una organización sin sesión: sólo el botón para entrar (no la página con
           un 401 al pie). -->
      <LoginGate v-if="installation && !auth.session" :return-to="route.fullPath" />
      <RouterView v-else />
    </main>
  </div>
</template>

<style scoped>
.ca { min-height: 100vh; background: var(--bg); color: var(--fg); }
.ca__bar { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: var(--tap-h-lg); padding: 0 1rem; border-bottom: 1px solid var(--border); background: var(--panel); }
.ca__brand { font-family: var(--font-display); font-weight: 600; font-size: var(--fs-body); color: var(--fg); text-decoration: none; }
.ca__who { display: flex; align-items: center; gap: 0.5rem; font-size: var(--fs-body-sm); color: var(--fg-mute); }
.ca__nav { padding: 0.5rem 1rem 0; max-width: 72rem; margin: 0 auto; box-sizing: border-box; }
.ca__seg { max-width: 24rem; }
.ca__tab { display: flex; align-items: center; justify-content: center; min-height: var(--tap-h); text-decoration: none; }
.ca__main { max-width: 72rem; margin: 0 auto; padding: 1.25rem 1rem 3rem; box-sizing: border-box; }
</style>
