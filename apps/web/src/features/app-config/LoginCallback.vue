<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { failureOf, useAppConfigStore } from './store';

// La vuelta de GitHub (`/configurar/entrar?code=…&state=…`): canjea el `code` y vuelve a donde se
// pidió entrar. Si no se puede, dice por qué y ofrece volver a entrar. El `code` sale de la barra
// de direcciones apenas se lee, para que no quede en el historial.

const route = useRoute();
const router = useRouter();
const store = useAppConfigStore();
const problem = ref<string | null>(null);

const REASONS = {
  denied: 'Cancelaste la entrada en GitHub.',
  state: 'Esta vuelta de GitHub no la pidió esta pestaña. Vuelve a entrar desde aquí.',
  code: 'GitHub no devolvió el código para entrar.',
} as const;

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

onMounted(async () => {
  const query = { code: text(route.query.code), state: text(route.query.state), error: text(route.query.error) };
  window.history.replaceState(window.history.state, '', route.path);
  try {
    const result = await store.finishLogin(query);
    if (result.ok) await router.replace(result.back);
    else problem.value = REASONS[result.reason];
  } catch (err) {
    problem.value = `No se pudo entrar: ${failureOf(err)}.`;
  }
});
</script>

<template>
  <section class="callback" aria-live="polite">
    <p v-if="!problem" class="callback__text">Entrando…</p>
    <template v-else>
      <p class="ff-error" role="alert" data-test="callback-error">✕ {{ problem }}</p>
      <RouterLink :to="{ name: 'app-orgs' }" class="btn callback__back">Volver a entrar</RouterLink>
    </template>
  </section>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.callback {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  align-items: flex-start;
}
.callback__text {
  margin: 0;
  color: var(--fg-dim);
}
.callback__back {
  min-height: var(--tap-h);
}
.callback__back:hover {
  background: var(--panel-top);
  color: var(--fg);
  text-decoration: none;
}
</style>
