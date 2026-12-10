<script setup lang="ts">
import { RouterLink, RouterView, useRouter } from 'vue-router';
import { useAppSessionStore } from '@/features/app-session/store';

// La página de config de la GitHub App (el build de Pages): la marca, quién entró y la pantalla.
// No es la bandeja del runner: no hay servers, ni asistente, ni webhooks.

const auth = useAppSessionStore();
const router = useRouter();

function logout() {
  auth.logout();
  void router.push({ name: 'home' });
}
</script>

<template>
  <div class="ca">
    <header class="ca__bar">
      <RouterLink :to="{ name: 'home' }" class="ca__brand">ia-flow</RouterLink>
      <span v-if="auth.session" class="ca__who">
        <span class="mono">@{{ auth.session.login }}</span>
        <button type="button" class="btn btn--ghost" @click="logout">Salir</button>
      </span>
    </header>
    <main class="ca__main">
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.ca { min-height: 100vh; background: var(--bg); color: var(--fg); }
.ca__bar { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: var(--tap-h-lg); padding: 0 1rem; border-bottom: 1px solid var(--border); background: var(--panel); }
.ca__brand { font-family: var(--font-display); font-weight: 600; font-size: var(--fs-body); color: var(--fg); text-decoration: none; }
.ca__who { display: flex; align-items: center; gap: 0.5rem; font-size: var(--fs-body-sm); color: var(--fg-mute); }
.ca__main { max-width: 72rem; margin: 0 auto; padding: 1.25rem 1rem 3rem; box-sizing: border-box; }
</style>
