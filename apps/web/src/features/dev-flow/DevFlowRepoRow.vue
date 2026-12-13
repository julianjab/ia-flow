<script setup lang="ts">
import type { DevFlowRepo, DevFlowRepoInput } from '@ia-flow/shared';
import { ref, watch } from 'vue';

// Un repo de la instalación: su interruptor (se guarda en el acto) y sus notas, que se abren aparte
// y se guardan con el estado de ahora. El switch es controlado: muestra lo guardado, y si guardar
// falla (un repo sin CI) vuelve solo y el error queda en la fila.

const props = defineProps<{ repo: DevFlowRepo; busy: boolean; error: string | null }>();
const emit = defineEmits<{ save: [input: DevFlowRepoInput] }>();

const editing = ref(false);
const notes = ref(props.repo.notes);
watch(
  () => props.repo.notes,
  (saved) => {
    if (!editing.value) notes.value = saved;
  },
);
const slug = props.repo.repo.replace('/', '-');

function toggle(event: Event) {
  const input = event.target as HTMLInputElement;
  const on = input.checked;
  input.checked = props.repo.enabled;
  emit('save', { enabled: on, notes: props.repo.notes });
}
function saveNotes() {
  editing.value = false;
  emit('save', { enabled: props.repo.enabled, notes: notes.value.trim() });
}
function cancel() {
  editing.value = false;
  notes.value = props.repo.notes;
}
</script>

<template>
  <li class="dr" :data-test="`dev-repo-${slug}`">
    <label class="dr__row">
      <input
        class="dr__switch"
        type="checkbox"
        role="switch"
        :checked="repo.enabled"
        :disabled="busy"
        :aria-label="`Flujo de desarrollo en ${repo.repo}`"
        :data-test="`dev-switch-${slug}`"
        @change="toggle"
      />
      <span class="dr__name">{{ repo.repo }}</span>
      <span class="dr__state">{{ busy ? 'guardando…' : repo.enabled ? 'prendido' : 'apagado' }}</span>
    </label>
    <p v-if="error" class="ff-error" role="alert" :data-test="`dev-error-${slug}`">✕ {{ error }}</p>
    <div v-if="editing" class="dr__notes">
      <label class="uc-label" :for="`dr-notes-${slug}`">Notas para los agentes</label>
      <textarea
        :id="`dr-notes-${slug}`"
        v-model="notes"
        class="ff-field ff-textarea"
        rows="4"
        maxlength="4000"
        placeholder="Cómo se valida (p. ej. bun run check), qué leer primero…"
        :data-test="`dev-notes-${slug}`"
      ></textarea>
      <p class="ff-hint">Vacías, los agentes leen el AGENTS.md o el CLAUDE.md del repo.</p>
      <div class="dr__actions">
        <button type="button" class="btn" @click="cancel">Cancelar</button>
        <button type="button" class="btn btn--primary" :disabled="busy" :data-test="`dev-save-notes-${slug}`" @click="saveNotes">Guardar notas</button>
      </div>
    </div>
    <div v-else class="dr__actions">
      <span class="dr__summary">{{ repo.notes ? repo.notes : 'Sin notas: los agentes leen su AGENTS.md o CLAUDE.md.' }}</span>
      <button type="button" class="btn" :data-test="`dev-edit-notes-${slug}`" @click="editing = true">{{ repo.notes ? 'Editar notas' : 'Agregar notas' }}</button>
    </div>
  </li>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.dr { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.75rem; min-width: 0; }
.dr + .dr { border-top: 1px solid var(--border-mute); }
.dr__row { display: flex; align-items: center; gap: 0.6rem; min-height: var(--tap-h); min-width: 0; cursor: pointer; }
.dr__switch {
  flex: none; position: relative; width: 2.5rem; height: 1.4rem; margin: 0; border-radius: 999px; background: var(--panel-hi);
  border: 1px solid var(--border-hi); appearance: none; cursor: pointer; transition: background 0.12s;
}
.dr__switch::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: calc(1.4rem - 6px); height: calc(1.4rem - 6px); border-radius: 50%;
  background: var(--fg-dim); transition: transform 0.12s, background 0.12s;
}
.dr__switch:checked { background: var(--primary); border-color: var(--primary); }
.dr__switch:checked::after { transform: translateX(1.1rem); background: var(--on-primary); }
.dr__switch:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.dr__switch:disabled { opacity: 0.6; cursor: progress; }
.dr__name { flex: 1 1 auto; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
.dr__state { flex: none; color: var(--fg-dim); font-size: var(--fs-body-sm); }
.dr__notes { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
.dr__actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
.dr__summary { flex: 1 1 12rem; min-width: 0; color: var(--fg-mute); font-size: var(--fs-body-sm); white-space: pre-line; overflow-wrap: anywhere; }
</style>
