<script setup lang="ts">
import type { AppInstallation } from '@ia-flow/shared';

// 0 · Dónde corre <org>: el runner compartido o el de la organización. Cambiar de runner todavía
// no se puede desde la App (falta guardar el runner de cada organización y mover su config: ver
// «Dependencias del motor» del SPEC), así que el segmentado sólo muestra cuál corre hoy.

defineProps<{ installation: AppInstallation }>();
</script>

<template>
  <section class="panel runner" aria-labelledby="runner-title">
    <h2 id="runner-title" class="runner__title">Dónde corre {{ installation.account.login }}</h2>
    <div class="seg" role="radiogroup" aria-label="Runner">
      <button
        type="button"
        class="seg__btn"
        role="radio"
        :aria-checked="!installation.runner.own"
        :aria-pressed="!installation.runner.own"
        disabled
      >
        Compartido (por defecto)
      </button>
      <button
        type="button"
        class="seg__btn"
        role="radio"
        :aria-checked="installation.runner.own"
        :aria-pressed="installation.runner.own"
        disabled
      >
        El de mi organización
      </button>
    </div>
    <p v-if="installation.runner.own && installation.runner.url" class="runner__url mono" data-test="runner-url">
      {{ installation.runner.url }}
    </p>
    <p class="runner__note">
      Cambiar de runner desde la App todavía no está disponible: hoy lo registra quien opera el
      runner compartido.
    </p>
  </section>
</template>

<style scoped>
.runner {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1rem;
}
.runner__title {
  margin: 0;
  font-size: var(--fs-body);
}
.runner .seg__btn {
  min-height: var(--tap-h);
}
.runner .seg__btn:disabled {
  cursor: default;
}
.runner__url {
  margin: 0;
  color: var(--fg-mute);
  font-size: var(--fs-body-sm);
  overflow-wrap: anywhere;
}
.runner__note {
  margin: 0;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
</style>
