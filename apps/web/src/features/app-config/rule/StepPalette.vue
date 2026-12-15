<script setup lang="ts">
import { ref } from 'vue';
import { useSavedSteps } from '../blocks/savedSteps';
import { type NewStepKind, STEP_TYPES, type Step } from '../model/steps';

// El menú «+ Paso»: se abre en flujo, debajo del botón (R6), con cada tipo y lo que hace, y abajo
// los pasos guardados de la fuente (si la pantalla los provee), que se insertan como copia.

defineProps<{ disabled?: boolean; label?: string }>();
const emit = defineEmits<{ pick: [kind: NewStepKind]; insert: [steps: Step[]] }>();
const open = ref(false);
const saved = useSavedSteps();
const failed = ref(false);

function pick(kind: NewStepKind) {
  open.value = false;
  emit('pick', kind);
}

async function insert(id: string) {
  const steps = await saved?.copy(id);
  failed.value = !steps;
  if (!steps) return;
  open.value = false;
  emit('insert', steps);
}
</script>

<template>
  <div class="palette">
    <button type="button" class="btn palette__open" :aria-expanded="open" :disabled="disabled" @click="open = !open">
      {{ label ?? '+ Paso' }}
    </button>
    <ul v-if="open" class="palette__list" aria-label="Tipos de paso">
      <li v-for="t in STEP_TYPES" :key="t.kind">
        <button type="button" class="palette__item" @click="pick(t.kind)">
          <span class="palette__name">{{ t.label }}</span>
          <span class="palette__hint">{{ t.hint }}</span>
        </button>
      </li>
      <template v-if="saved && saved.list.value.length > 0">
        <li class="palette__group" aria-hidden="true">Guardados</li>
        <li v-for="s in saved.list.value" :key="s.id">
          <button type="button" class="palette__item" data-test="saved-steps" @click="insert(s.id)">
            <span class="palette__name">{{ s.name ?? s.id }}</span>
            <span class="palette__hint">Se inserta una copia: lo que cambies acá no cambia el guardado.</span>
          </button>
        </li>
      </template>
      <li v-if="failed" class="palette__error" role="alert">No se pudieron leer los pasos guardados.</li>
    </ul>
  </div>
</template>

<style scoped>
.palette {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  align-items: flex-start;
}
.palette__open {
  min-height: var(--tap-h);
}
.palette__list {
  display: grid;
  gap: 0.25rem;
  width: 100%;
  max-width: 30rem;
  margin: 0;
  padding: 0.25rem;
  border: 1px solid var(--border-hi);
  border-radius: var(--radius);
  background: var(--panel);
  list-style: none;
}
.palette__item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  min-height: var(--tap-h);
  padding: 0.35rem 0.6rem;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--fg);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.palette__item:hover,
.palette__item:focus-visible {
  background: var(--panel-hi);
}
.palette__name {
  font-weight: 600;
}
.palette__hint {
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.palette__group {
  padding: 0.4rem 0.6rem 0;
  color: var(--fg-dim);
  font-size: var(--fs-chrome);
}
.palette__error {
  padding: 0.35rem 0.6rem;
  color: var(--danger);
  font-size: var(--fs-body-sm);
}
</style>
