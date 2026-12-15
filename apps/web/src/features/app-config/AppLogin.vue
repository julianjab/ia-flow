<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useAppConfigStore } from './store';

// 0 · Entrar: «Antes de entrar» con «Entrar con GitHub» (el OAuth de la App) y «Si no ves tu
// organización» con el link para instalarla. Sin login en el runner, el botón dice por qué no.

const props = defineProps<{ back: string }>();
const store = useAppConfigStore();
const going = ref(false);

onMounted(() => {
  if (!store.info) void store.loadInfo();
});

const installUrl = computed(() =>
  store.info?.slug ? `https://github.com/apps/${store.info.slug}/installations/new` : null,
);

async function login() {
  going.value = true;
  const url = await store.loginUrl(props.back);
  if (url) window.location.assign(url);
  else going.value = false;
}
</script>

<template>
  <div class="login">
    <section class="panel login__card" aria-labelledby="login-title">
      <h2 id="login-title" class="login__title">Configura cómo trabajan tus agentes</h2>
      <p class="login__text">
        Entras con tu cuenta de GitHub. No guardamos tu contraseña; GitHub nos dice en qué
        organizaciones está instalada la App.
      </p>
      <button
        type="button"
        class="btn btn--primary login__btn"
        :disabled="going || store.info?.login_available === false"
        data-test="login"
        @click="login"
      >
        Entrar con GitHub
      </button>
      <p v-if="store.info?.login_available === false" class="ff-hint" data-test="no-login">
        Este runner no tiene el login de la App configurado.
      </p>
    </section>
    <section class="panel login__card" aria-labelledby="install-title">
      <h2 id="install-title" class="login__title">Si no ves tu organización</h2>
      <p class="login__text">
        Hay que instalar la App de ia-flow en ella. Puede hacerlo quien administra la organización
        en GitHub.
      </p>
      <a v-if="installUrl" class="btn login__btn" :href="installUrl" target="_blank" rel="noopener">
        Instalar en otra organización
      </a>
    </section>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.login {
  display: grid;
  gap: 0.75rem;
}
.login__card {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1rem;
}
.login__title {
  margin: 0;
  font-size: var(--fs-body);
}
.login__text {
  margin: 0;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.login__btn {
  align-self: flex-start;
  min-height: var(--tap-h);
}
a.login__btn:hover {
  background: var(--panel-top);
  color: var(--fg);
  text-decoration: none;
}
@media (min-width: 768px) {
  .login {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
