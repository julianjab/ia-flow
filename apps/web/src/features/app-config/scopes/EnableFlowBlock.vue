<script setup lang="ts">
import type { AppFlowRequest, AppInstallation, AppRepo, AppScopeKind } from '@ia-flow/shared';
import { computed, ref } from 'vue';

// 1 · Prender flujo: un Project de la cuenta (su número y los repos que lista) o un repo sin flujo.
// La plantilla es la del runner por defecto: la App todavía no lista las plantillas.

const props = defineProps<{
  installation: AppInstallation;
  /** Los repos que se pueden elegir (los de la instalación sin flujo propio). */
  repos: AppRepo[];
  busy: boolean;
}>();
const emit = defineEmits<{
  enable: [scope: { kind: AppScopeKind; id: string }, body: AppFlowRequest];
}>();

const kind = ref<AppScopeKind>('project');
const number = ref<number | null>(null);
const picked = ref<string[]>([]);
const repo = ref<string>('');

const owner = computed(() => props.installation.account.login);
const ownerKind = computed(() => (props.installation.account.type === 'Organization' ? 'orgs' : 'users'));
const chosenRepo = computed(() => props.repos.find((r) => r.full_name === repo.value));
const ready = computed(() =>
  kind.value === 'project'
    ? number.value !== null && Number.isInteger(number.value) && number.value > 0
    : chosenRepo.value !== undefined,
);

function toggle(fullName: string) {
  picked.value = picked.value.includes(fullName)
    ? picked.value.filter((name) => name !== fullName)
    : [...picked.value, fullName];
}

function submit() {
  if (!ready.value) return;
  if (kind.value === 'project' && number.value !== null) {
    emit(
      'enable',
      { kind: 'project', id: String(number.value) },
      {
        enabled: true,
        board: { owner_kind: ownerKind.value, owner: owner.value, number: number.value },
        repos: picked.value,
      },
    );
    return;
  }
  const target = chosenRepo.value;
  if (!target) return;
  const [repoOwner = owner.value, name = ''] = target.full_name.split('/');
  emit('enable', { kind: 'repo', id: String(target.id) }, { enabled: true, board: { owner: repoOwner, repo: name } });
}
</script>

<template>
  <section class="panel enable" aria-labelledby="enable-title">
    <h2 id="enable-title" class="enable__title">Prender flujo</h2>
    <div class="ff-row">
      <span class="uc-label" id="enable-kind">Ámbito</span>
      <div class="seg" role="radiogroup" aria-labelledby="enable-kind">
        <button
          v-for="k in (['project', 'repo'] as const)"
          :key="k"
          type="button"
          class="seg__btn"
          role="radio"
          :aria-checked="kind === k"
          :aria-pressed="kind === k"
          @click="kind = k"
        >
          {{ k === 'project' ? 'Proyecto' : 'Repo' }}
        </button>
      </div>
    </div>

    <template v-if="kind === 'project'">
      <label class="ff-row">
        <span class="uc-label">Cuál</span>
        <input
          v-model.number="number"
          class="ff-field"
          type="number"
          min="1"
          inputmode="numeric"
          :placeholder="`Número del Project de ${owner}`"
          data-test="project-number"
        />
      </label>
      <fieldset class="enable__repos">
        <legend class="uc-label">Repos</legend>
        <p v-if="repos.length === 0" class="ff-hint">No hay repos sin flujo en {{ owner }}.</p>
        <button
          v-for="r in repos"
          :key="r.id"
          type="button"
          class="filter-chip mono"
          :aria-pressed="picked.includes(r.full_name)"
          @click="toggle(r.full_name)"
        >
          {{ r.full_name }}
        </button>
      </fieldset>
    </template>
    <label v-else class="ff-row">
      <span class="uc-label">Cuál</span>
      <select v-model="repo" class="ff-field" data-test="repo-pick">
        <option value="" disabled>Elige un repo</option>
        <option v-for="r in repos" :key="r.id" :value="r.full_name">{{ r.full_name }}</option>
      </select>
    </label>

    <button
      type="button"
      class="btn btn--primary enable__go"
      :disabled="!ready || busy"
      data-test="enable"
      @click="submit"
    >
      Prender
    </button>
  </section>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.enable {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem;
}
.enable__title {
  margin: 0;
  font-size: var(--fs-body);
}
.enable .seg__btn {
  min-height: var(--tap-h);
}
.enable__repos {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.enable__repos legend {
  margin-bottom: 0.35rem;
  padding: 0;
}
.enable__repos .filter-chip {
  min-height: var(--tap-h);
}
.enable__go {
  align-self: flex-start;
  min-height: var(--tap-h);
}
</style>
