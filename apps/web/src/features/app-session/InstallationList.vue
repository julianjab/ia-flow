<script setup lang="ts">
import type { AppInstallationsResponse } from '@ia-flow/shared';
import { onMounted, ref } from 'vue';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { getInstallations } from '@/features/app-session/api';

// Dónde está instalada la App y la persona puede entrar. Editar sólo puede quien administra la
// organización; el resto ve los flujos sin tocarlos.

const emit = defineEmits<{ expired: [] }>();
const data = ref<AppInstallationsResponse | null>(null);
const error = ref<string | null>(null);

async function load() {
  try {
    data.value = await getInstallations();
    error.value = null;
  } catch (err) {
    error.value = extractErrorMessage(err);
    if (/venció|Entr[aá] con GitHub/.test(error.value)) emit('expired');
  }
}
onMounted(load);

const installUrl = `https://github.com/apps/${import.meta.env.VITE_APP_SLUG ?? 'ia-flow'}/installations/new`;
</script>

<template>
  <section class="il" aria-labelledby="il-h">
    <h2 id="il-h" class="il__h">Tus organizaciones</h2>
    <div v-if="error" class="il__err" role="alert">
      <p>✕ {{ error }}</p>
      <button type="button" class="btn" @click="load">Reintentar</button>
    </div>
    <p v-else-if="!data" class="il__note">Buscando dónde está instalada…</p>
    <template v-else>
      <p v-if="!data.installations.length" class="il__note">Todavía no instalaste ia-flow en ninguna cuenta.</p>
      <ul class="il__list">
        <li v-for="i in data.installations" :key="i.id">
          <RouterLink :to="{ name: 'installation', params: { installation: String(i.id) } }" class="il__row" :data-test="`installation-${i.id}`">
            <span class="il__account">{{ i.account }}</span>
            <span class="il__meta">{{ i.account_type === 'Organization' ? 'Organización' : 'Cuenta' }} · {{ i.can_admin ? 'la administras' : 'sólo lectura' }}</span>
          </RouterLink>
        </li>
      </ul>
      <a :href="installUrl" class="btn il__install">+ Instalar en otra cuenta</a>
    </template>
  </section>
</template>

<style scoped>
.il { display: flex; flex-direction: column; gap: 0.75rem; }
.il__h { margin: 0; font-size: var(--fs-body); }
.il__note { margin: 0; color: var(--fg-dim); }
.il__err { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; color: var(--danger); }
.il__err p { margin: 0; }
.il__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.4rem; }
.il__row {
  display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; min-height: var(--tap-h-lg); padding: 0 1rem;
  border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--panel-alt); color: var(--fg); text-decoration: none;
}
.il__row:hover { background: var(--panel-hi); }
.il__row:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.il__account { font-weight: 600; }
.il__meta { font-size: var(--fs-chrome); color: var(--fg-dim); }
.il__install { align-self: flex-start; text-decoration: none; }
</style>
