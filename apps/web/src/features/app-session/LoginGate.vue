<script setup lang="ts">
import { computed } from 'vue';
import { loginUrl } from '@/features/app-session/session';

// Lo que ve quien llega a una página de una organización sin sesión: el botón para entrar, arriba,
// en vez de la página con un error al pie. Al volver de GitHub sigue en la misma página.

const props = defineProps<{ returnTo: string }>();
const clientId = import.meta.env.VITE_APP_CLIENT_ID;
const login = computed(() => (clientId ? loginUrl(clientId, props.returnTo) : null));
</script>

<template>
  <section class="lg" aria-labelledby="lg-h">
    <h1 id="lg-h" class="lg__title">Entra con GitHub</h1>
    <p class="lg__lead">Para ver y editar esta organización, entra con la cuenta de GitHub que la administra.</p>
    <a v-if="login" :href="login" class="btn btn--primary lg__cta" data-test="login">Entrar con GitHub</a>
    <p v-else class="lg__err" role="alert">✕ Falta VITE_APP_CLIENT_ID en el build: no se puede entrar.</p>
  </section>
</template>

<style scoped>
.lg { display: flex; flex-direction: column; gap: 1rem; max-width: 46rem; }
.lg__title { margin: 0; font-size: var(--fs-display); }
.lg__lead { margin: 0; color: var(--fg-mute); font-size: var(--fs-body); }
.lg__cta { align-self: flex-start; display: inline-flex; align-items: center; height: var(--tap-h-lg); text-decoration: none; }
.lg__err { margin: 0; color: var(--danger); }
</style>
