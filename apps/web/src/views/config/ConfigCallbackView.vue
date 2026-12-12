<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { callbackIsOurs, takeReturnTo } from '@/features/app-session/session';
import { useAppSessionStore } from '@/features/app-session/store';

// A dónde vuelve GitHub: al entrar, o al terminar de instalar la App (con `installation_id`). Se
// cambia el `code` por la sesión y se sigue a la instalación, a la página que pidió entrar o a la
// lista.

const auth = useAppSessionStore();
const router = useRouter();
const error = ref<string | null>(null);

onMounted(async () => {
  const query = new URLSearchParams(window.location.search);
  const code = query.get('code');
  if (query.get('error')) return void (error.value = query.get('error_description') ?? query.get('error'));
  if (!code || !callbackIsOurs(query)) return void (error.value = 'Este regreso de GitHub no salió de esta página.');
  try {
    await auth.finishLogin(code);
    const installation = query.get('installation_id');
    const back = takeReturnTo();
    await router.replace(installation ? { name: 'installation', params: { installation } } : (back ?? { name: 'home' }));
  } catch (err) {
    error.value = extractErrorMessage(err);
  }
});
</script>

<template>
  <div class="cb">
    <template v-if="error">
      <p class="cb__err" role="alert">✕ {{ error }}</p>
      <p class="cb__fix">→ <RouterLink :to="{ name: 'home' }" class="link">Volver a entrar</RouterLink></p>
    </template>
    <p v-else class="cb__note">Entrando con GitHub…</p>
  </div>
</template>

<style scoped>
.cb p { margin: 0 0 0.5rem; }
.cb__err { color: var(--danger); }
.cb__fix { color: var(--info); }
.cb__note { color: var(--fg-dim); }
</style>
