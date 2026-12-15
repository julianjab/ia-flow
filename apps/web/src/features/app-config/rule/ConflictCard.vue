<script setup lang="ts">
import { computed, ref } from 'vue';
import { stringify } from 'yaml';
import DiffBlock from '@/ui/DiffBlock.vue';
import { lineDiff } from '../model/plain';

// Si alguien guardó antes que tú (409 por `if_rev`): «Ver los dos» compara la guardada con la
// tuya; «Abrir la guardada» descarta lo tuyo y abre la que está.

const props = defineProps<{ theirs: Record<string, unknown> | null; mine: Record<string, unknown> }>();
const emit = defineEmits<{ compare: []; reopen: [] }>();

const showing = ref(false);
const lines = computed(() => (props.theirs ? lineDiff(stringify(props.theirs), stringify(props.mine)) : []));

function compare() {
  showing.value = true;
  emit('compare');
}
</script>

<template>
  <section class="conflict" role="alert" aria-labelledby="conflict-title" data-test="conflict">
    <h4 id="conflict-title" class="conflict__title">Si alguien guardó antes que tú</h4>
    <p class="conflict__text">
      La regla cambió desde que la abriste. Tus cambios siguen aquí, sin guardar.
    </p>
    <div class="conflict__actions">
      <button type="button" class="btn" @click="compare">Ver los dos</button>
      <button type="button" class="btn btn--danger" @click="emit('reopen')">Abrir la guardada</button>
    </div>
    <template v-if="showing">
      <p v-if="!theirs" class="conflict__text">Leyendo la guardada…</p>
      <DiffBlock v-else :lines="lines" label="La guardada (−) contra la tuya (+)" />
    </template>
  </section>
</template>

<style scoped>
.conflict {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--warn);
  border-radius: var(--radius);
  background: var(--yellow-bg);
}
.conflict__title {
  margin: 0;
  font-size: var(--fs-body);
}
.conflict__text {
  margin: 0;
  font-size: var(--fs-body-sm);
}
.conflict__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.conflict__actions .btn {
  min-height: var(--tap-h);
}
</style>
