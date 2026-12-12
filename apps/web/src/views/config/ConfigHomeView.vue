<script setup lang="ts">
import { computed } from 'vue';
import InstallationList from '@/features/app-session/InstallationList.vue';
import { loginUrl } from '@/features/app-session/session';
import { useAppSessionStore } from '@/features/app-session/store';

// La entrada: sin login, qué es esto y «Entrar con GitHub»; con login, dónde está instalada.

const auth = useAppSessionStore();
const clientId = import.meta.env.VITE_APP_CLIENT_ID;
const login = computed(() => (clientId ? loginUrl(clientId) : null));
</script>

<template>
  <div class="ch">
    <h1 class="ch__title">Configura tus agentes</h1>
    <template v-if="!auth.session">
      <p class="ch__lead">Elige qué agente corre cuando un issue cambia de columna o un PR recibe actividad, en los repos donde instalaste ia-flow.</p>
      <a v-if="login" :href="login" class="btn btn--primary ch__cta" data-test="login">Entrar con GitHub</a>
      <p v-else class="ch__err" role="alert">✕ Falta VITE_APP_CLIENT_ID en el build: no se puede entrar.</p>
    </template>
    <InstallationList v-else @expired="auth.logout()" />
  </div>
</template>

<style scoped>
.ch { display: flex; flex-direction: column; gap: 1rem; max-width: 46rem; }
.ch__title { margin: 0; font-size: var(--fs-display); }
.ch__lead { margin: 0; color: var(--fg-mute); font-size: var(--fs-body); }
.ch__cta { align-self: flex-start; height: var(--tap-h-lg); text-decoration: none; }
.ch__err { margin: 0; color: var(--danger); }
</style>
