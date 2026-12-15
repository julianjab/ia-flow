<script setup lang="ts">
import type { AppInstallation } from '@ia-flow/shared';
import { RouterLink } from 'vue-router';

// 0 · Tus organizaciones: una fila por instalación que ve la persona, con su runner, si la
// administra y «Abrir» (o «Ver», si sólo lee).

defineProps<{ installations: AppInstallation[] }>();

const runnerText = (i: AppInstallation) => (i.runner.own ? 'runner propio de la organización' : 'runner compartido');
</script>

<template>
  <ul class="orgs" aria-label="Tus organizaciones">
    <li v-for="i in installations" :key="i.id" class="orgs__row" data-test="org">
      <span class="orgs__logo" aria-hidden="true">{{ i.account.login.slice(0, 1) }}</span>
      <span class="orgs__main">
        <span class="orgs__name">{{ i.account.login }}</span>
        <span class="orgs__meta">{{ runnerText(i) }}</span>
      </span>
      <span class="orgs__chip" :class="{ 'orgs__chip--admin': i.can_admin }">
        {{ i.can_admin ? 'Administras' : 'Sólo lectura' }}
      </span>
      <RouterLink :to="{ name: 'app-scopes', params: { inst: i.id } }" class="btn orgs__open">
        {{ i.can_admin ? 'Abrir' : 'Ver' }}
      </RouterLink>
    </li>
  </ul>
</template>

<style scoped>
.orgs {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.orgs__row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.65rem 1rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--panel);
}
.orgs__logo {
  display: grid;
  flex: none;
  place-items: center;
  width: 2rem;
  height: 2rem;
  border-radius: var(--radius-sm);
  background: var(--panel-alt);
  color: var(--fg);
  font-weight: 600;
}
.orgs__main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.orgs__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.orgs__meta {
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.orgs__chip {
  flex: none;
  padding: 0 0.5rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--fg-dim);
  font-size: var(--fs-chrome);
  line-height: var(--row-h);
}
.orgs__chip--admin {
  border-color: var(--info);
  color: var(--info);
}
.orgs__open {
  flex: none;
  min-height: var(--tap-h);
}
.orgs__open:hover {
  background: var(--panel-top);
  color: var(--fg);
  text-decoration: none;
}
</style>
