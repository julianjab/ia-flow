<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import ConfirmDialog from '@/ui/ConfirmDialog.vue';
import AppLogin from '../AppLogin.vue';
import PeekYaml from '../blocks/PeekYaml.vue';
import { useLibraryStore } from '../libraryStore';
import ProblemList from '../rule/ProblemList.vue';
import { useRuleStore } from '../ruleStore';
import { scopeOfParams } from '../rules/scopeRoute';
import { useAppConfigStore } from '../store';
import LibraryList, { type LibraryItem } from './LibraryList.vue';
import SaveAsCondition from './SaveAsCondition.vue';
import SavedStepsEditor from './SavedStepsEditor.vue';

// 9 · Bloques propios del ámbito: las condiciones con nombre y los pasos guardados (se crean, se
// editan y se borran acá) y los topes guardados (se guardan desde Topes de una regla con «Guardar
// como…»; acá se leen).

const props = defineProps<{ params: Record<string, string>; back: string }>();
const app = useAppConfigStore();
const rules = useRuleStore();
const library = useLibraryStore();
const scope = computed(() => scopeOfParams(props.params));

watch(
  () => [scope.value, app.token] as const,
  ([s, token]) => {
    if (!s || !token) return;
    if (app.installationId !== s.installationId || !app.installations) void app.openInstallation(s.installationId);
    void rules.load(s);
  },
  { immediate: true },
);

const savedSteps = computed(() => (rules.summary?.blocks ?? []).filter((b) => b.kind === 'steps'));
const items = computed<LibraryItem[]>(() => [
  ...rules.conditions.map((id) => ({ kind: 'conditions' as const, id })),
  ...savedSteps.value.map((b) => ({ kind: 'steps' as const, id: b.id, ...(b.name ? { name: b.name } : {}) })),
  ...rules.policies.map((id) => ({ kind: 'policies' as const, id })),
]);

/** Lo abierto: `<kind>/<id>`, `nueva` (condición) o `nuevos` (pasos). */
const open = ref<string | null>(null);
const openDoc = computed(() => {
  if (!open.value || !open.value.includes('/')) return undefined;
  const [kind, id] = open.value.split('/') as [LibraryItem['kind'], string];
  return library.docOf(kind, id);
});

async function openItem(item: LibraryItem) {
  const key = `${item.kind}/${item.id}`;
  if (open.value === key) {
    open.value = null;
    return;
  }
  if (await library.read(item.kind, [item.id])) open.value = key;
}

async function save(kind: 'conditions' | 'steps', id: string, doc: Record<string, unknown>) {
  if (await library.apply([{ kind, id, doc }])) open.value = null;
}

/** Lo abierto que se puede borrar desde acá: una condición o unos pasos. */
const removable = computed((): { kind: 'conditions' | 'steps'; id: string } | null => {
  const [kind, id] = (open.value ?? '').split('/');
  return (kind === 'conditions' || kind === 'steps') && id ? { kind, id } : null;
});
const removing = ref(false);
async function remove() {
  removing.value = false;
  const target = removable.value;
  if (target && (await library.apply([{ kind: target.kind, id: target.id, doc: null }]))) open.value = null;
}
</script>

<template>
  <div class="library">
    <AppLogin v-if="!app.token" :back="back" />
    <p v-else-if="!scope" class="ff-error" role="alert">✕ Esta dirección no es la de un ámbito.</p>
    <template v-else>
      <nav class="library__crumb" aria-label="Ruta">
        <RouterLink :to="{ name: 'app-rules', params: { inst: params.inst, kind: params.kind, scope: params.scope } }" class="link">Reglas</RouterLink>
        <span aria-hidden="true">›</span>
        <span>Bloques propios</span>
      </nav>
      <div class="section-header library__head">
        <div class="section-head-text"><h2 class="library__title">Bloques propios</h2></div>
        <div v-if="app.canAdmin" class="section-head-actions">
          <button type="button" class="btn" data-test="new-steps" @click="open = 'nuevos'">+ Pasos</button>
          <button type="button" class="btn btn--primary" data-test="new-condition" @click="open = 'nueva'">+ Condición</button>
        </div>
      </div>
      <p v-if="library.error || rules.error" class="ff-error" role="alert">✕ {{ library.error ?? rules.error }}</p>
      <ProblemList :problems="library.problems.filter((p) => p.severity === 'error')" />

      <SaveAsCondition
        v-if="open === 'nueva' || open?.startsWith('conditions/')"
        :key="open ?? ''"
        :doc="openDoc"
        :events="rules.events ?? []"
        :saved="rules.conditions"
        :taken="rules.conditions"
        :disabled="!app.canAdmin || library.saving"
        @save="(id, doc) => save('conditions', id, doc)"
        @cancel="open = null"
      />
      <SavedStepsEditor
        v-if="open === 'nuevos' || open?.startsWith('steps/')"
        :key="open ?? ''"
        :doc="openDoc"
        :taken="savedSteps.map((b) => b.id)"
        :agents="rules.agents"
        :actions="rules.actions"
        :disabled="!app.canAdmin || library.saving"
        @save="(id, doc) => save('steps', id, doc)"
        @cancel="open = null"
      />
      <button
        v-if="removable && app.canAdmin"
        type="button"
        class="btn btn--danger library__remove"
        @click="removing = true"
      >
        {{ removable.kind === 'steps' ? 'Borrar pasos…' : 'Borrar condición…' }}
      </button>
      <PeekYaml v-if="open?.startsWith('policies/') && openDoc" :value="openDoc" label="Los topes en YAML" />

      <div v-if="!rules.summary" class="library__loading" aria-busy="true">
        <span class="sr-only">cargando</span>
        <div v-for="i in 2" :key="i" class="skeleton library__bone" aria-hidden="true" />
      </div>
      <LibraryList v-else :items="items" :open="open" @open="openItem" />

      <ConfirmDialog
        :open="removing"
        :title="removable?.kind === 'steps' ? 'Borrar los pasos' : 'Borrar la condición'"
        :message="
          removable?.kind === 'steps'
            ? 'Las reglas que ya los copiaron no cambian: la copia es suya.'
            : 'Las reglas que la usan dejan de cargar hasta que la quites de su Sólo si.'
        "
        confirm-label="Borrar"
        danger
        @confirm="remove"
        @cancel="removing = false"
      />
    </template>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.library {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.library__crumb {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.library__crumb .link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap-h);
}
.library__head {
  margin-bottom: 0;
}
.library__title {
  margin: 0;
  font-size: var(--fs-num);
}
.library .btn {
  min-height: var(--tap-h);
}
.library__remove {
  align-self: flex-start;
}
.library__loading {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.library__bone {
  height: 3rem;
  border-radius: var(--radius);
}
</style>
