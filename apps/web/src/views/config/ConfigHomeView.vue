<script setup lang="ts">
import InstallationList from '@/features/app-session/InstallationList.vue';
import RunnerPicker from '@/features/app-session/RunnerPicker.vue';
import { useAppSessionStore } from '@/features/app-session/store';
import { useLoginUrl } from '@/features/app-session/useLoginUrl';

// La entrada: sin login, qué es esto y «Entrar con GitHub»; con login, dónde está instalada.

const auth = useAppSessionStore();
const login = useLoginUrl();
</script>

<template>
  <div class="ch">
    <h1 class="ch__title">Configura tus agentes</h1>
    <template v-if="!auth.session">
      <p class="ch__lead">Elige qué agente corre cuando un issue cambia de columna o un PR recibe actividad, en los repos donde instalaste ia-flow.</p>
      <a v-if="login" :href="login" class="btn btn--primary ch__cta" data-test="login">Entrar con GitHub</a>
      <p v-else class="ch__err" role="alert">✕ Este runner no dice con qué App entrar (ni el build trae VITE_APP_CLIENT_ID).</p>
    </template>
    <InstallationList v-else @expired="auth.logout()" />
    <RunnerPicker @changed="auth.logout()" />
  </div>
</template>

<style scoped>
.ch { display: flex; flex-direction: column; gap: 1rem; max-width: 46rem; }
.ch__title { margin: 0; font-size: var(--fs-display); }
.ch__lead { margin: 0; color: var(--fg-mute); font-size: var(--fs-body); }
.ch__cta { align-self: flex-start; height: var(--tap-h-lg); text-decoration: none; }
.ch__err { margin: 0; color: var(--danger); }
</style>
