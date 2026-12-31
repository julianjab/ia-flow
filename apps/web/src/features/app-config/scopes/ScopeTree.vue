<script setup lang="ts">
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import ToggleSwitch from '@/ui/ToggleSwitch.vue';
import { projectName, type RepoRow, type ScopeTree } from '../model/scopeTree';

// 1 · Ámbito: los proyectos con sus repos colgados, los repos con flujo propio y los que no tienen
// flujo. Cada repo dice qué flujo corre en él («Propio» o «Sigue a <proyecto>»). Las acciones se
// emiten; quien las corre (y confirma las que descartan algo) es `ScopesPanel`.

export type ScopeAction =
  | { type: 'enable-repo'; fullName: string; repoId: number }
  | { type: 'disable'; kind: 'repo' | 'project'; id: string; name: string }
  | { type: 'separate'; fullName: string; repoId: number; project: string }
  | { type: 'return'; id: string; fullName: string; project: string };

const props = defineProps<{
  installationId: number;
  tree: ScopeTree;
  /** El id de cada repo por `owner/repo` en minúsculas (el ámbito de un repo es su id). */
  repoIds: ReadonlyMap<string, number>;
  canAdmin: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ act: [action: ScopeAction] }>();

type Filter = 'all' | 'projects' | 'repos';
const filter = ref<Filter>('all');
const query = ref('');
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'projects', label: 'Proyectos' },
  { id: 'repos', label: 'Repos' },
];

const matches = (name: string) => name.toLowerCase().includes(query.value.trim().toLowerCase());
const projects = computed(() =>
  filter.value === 'repos'
    ? []
    : props.tree.projects.filter((p) => matches(projectName(p.scope)) || p.repos.some((r) => matches(r.fullName))),
);
const ownRepos = computed(() => (filter.value === 'projects' ? [] : props.tree.repos.filter((r) => matches(r.fullName))));
const idle = computed(() => (filter.value === 'projects' ? [] : props.tree.idle.filter((r) => matches(r.full_name))));
const empty = computed(() => projects.value.length + ownRepos.value.length + idle.value.length === 0);

const rulesOf = (kind: 'repo' | 'project', id: string) => ({
  name: 'app-rules',
  params: { inst: props.installationId, kind, scope: id },
});

const idOf = (fullName: string) => props.repoIds.get(fullName.toLowerCase());
const locked = computed(() => !props.canAdmin || props.busy);

function separate(row: RepoRow, project: string) {
  const repoId = idOf(row.fullName);
  if (repoId !== undefined) emit('act', { type: 'separate', fullName: row.fullName, repoId, project });
}
</script>

<template>
  <div class="tree">
    <div class="tree__controls">
      <div class="seg" role="radiogroup" aria-label="Qué mostrar">
        <button
          v-for="f in FILTERS"
          :key="f.id"
          type="button"
          class="seg__btn"
          role="radio"
          :aria-checked="filter === f.id"
          :aria-pressed="filter === f.id"
          @click="filter = f.id"
        >
          {{ f.label }}
        </button>
      </div>
      <input v-model="query" class="ff-field tree__search" type="search" placeholder="Buscar" aria-label="Buscar" />
    </div>

    <p v-if="empty" class="tree__empty">Nada coincide con la búsqueda.</p>

    <ul class="tree__list">
      <li v-for="p in projects" :key="`p-${p.scope.id}`" class="tree__group">
        <div class="row" data-test="project">
          <span class="row__main">
            <span class="row__name">{{ projectName(p.scope) }}</span>
            <span class="row__meta">Proyecto · {{ p.repos.length }} {{ p.repos.length === 1 ? 'repo' : 'repos' }}</span>
          </span>
          <span class="chip">{{ p.scope.template }}</span>
          <ToggleSwitch
            :checked="true"
            label="Prendido"
            :disabled="locked"
            @change="emit('act', { type: 'disable', kind: 'project', id: p.scope.id, name: projectName(p.scope) })"
          />
          <RouterLink :to="rulesOf('project', p.scope.id)" class="btn row__open">Reglas</RouterLink>
        </div>
        <ul class="tree__children">
          <li v-for="r in p.repos" :key="r.fullName" class="row row--child" data-test="child">
            <span class="row__main"><span class="row__name mono">{{ r.fullName }}</span></span>
            <template v-if="r.scope">
              <span class="chip chip--own">Propio</span>
              <button
                type="button"
                class="btn btn--ghost"
                :disabled="locked"
                @click="emit('act', { type: 'return', id: r.scope.id, fullName: r.fullName, project: projectName(p.scope) })"
              >
                Volver al proyecto
              </button>
              <RouterLink :to="rulesOf('repo', r.scope.id)" class="btn row__open">Reglas</RouterLink>
            </template>
            <template v-else>
              <span class="chip">Sigue a {{ projectName(p.scope) }}</span>
              <button
                type="button"
                class="btn btn--ghost"
                :disabled="locked || idOf(r.fullName) === undefined"
                @click="separate(r, projectName(p.scope))"
              >
                Separar
              </button>
            </template>
          </li>
        </ul>
      </li>

      <li v-for="r in ownRepos" :key="`r-${r.fullName}`" class="row" data-test="own-repo">
        <span class="row__main">
          <span class="row__name mono">{{ r.fullName }}</span>
          <span class="row__meta">Repo</span>
        </span>
        <span class="chip chip--own">Propio</span>
        <ToggleSwitch
          :checked="true"
          label="Prendido"
          :disabled="locked"
          @change="emit('act', { type: 'disable', kind: 'repo', id: r.scope?.id ?? '', name: r.fullName })"
        />
        <RouterLink v-if="r.scope" :to="rulesOf('repo', r.scope.id)" class="btn row__open">Reglas</RouterLink>
      </li>

      <li v-for="r in idle" :key="`i-${r.id}`" class="row row--idle" data-test="idle-repo">
        <span class="row__main">
          <span class="row__name mono">{{ r.full_name }}</span>
          <span class="row__meta">Repo · sin flujo</span>
        </span>
        <ToggleSwitch
          :checked="false"
          label="Apagado"
          :disabled="locked"
          @change="emit('act', { type: 'enable-repo', fullName: r.full_name, repoId: r.id })"
        />
      </li>
    </ul>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.tree {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.tree__controls {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.tree__search {
  min-height: var(--tap-h);
}
.tree__empty {
  margin: 0;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.tree__list,
.tree__children {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.tree__group {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.tree__children {
  padding-left: 1.25rem;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--panel);
}
.row--child {
  background: var(--panel-alt);
}
.row__main {
  display: flex;
  flex: 1 1 12rem;
  flex-direction: column;
  min-width: 0;
}
.row__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.row__name.mono {
  font-weight: 500;
}
.row__meta {
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.chip {
  flex: none;
  padding: 0 0.5rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--fg-dim);
  font-size: var(--fs-chrome);
  line-height: var(--row-h);
}
.chip--own {
  border-color: var(--info);
  color: var(--info);
}
.row .btn {
  min-height: var(--tap-h);
}
.row__open:hover {
  background: var(--panel-top);
  color: var(--fg);
  text-decoration: none;
}
@media (min-width: 768px) {
  .tree__controls {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
  .tree__controls .seg {
    flex: 0 1 20rem;
  }
  .tree__search {
    flex: 0 1 16rem;
  }
  .tree__children {
    padding-left: 2.5rem;
  }
}
</style>
