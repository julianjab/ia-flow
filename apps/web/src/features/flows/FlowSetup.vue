<script setup lang="ts">
import type { FlowCatalog, FlowInput, FlowSource } from '@ia-flow/shared';
import { computed } from 'vue';
import { withSource, withTemplate } from '@/features/flows/draft';

// Lo que arma el flujo: de dónde lee el estado, qué repos mira y con qué plantilla de agentes
// arranca. Cambiar de fuente o de plantilla reacomoda los agentes (`draft.ts`).

const props = defineProps<{ input: FlowInput; catalog: FlowCatalog; freeRepos: string[]; sourceChanged: boolean }>();
const emit = defineEmits<{ update: [input: FlowInput] }>();

const projectKey = (owner: string, number: number) => `${owner}#${number}`;
const currentProject = computed(() =>
  props.input.source.kind === 'project' ? projectKey(props.input.source.owner, props.input.source.number) : '',
);
const currentIssues = computed(() => (props.input.source.kind === 'issues' ? props.input.source.project : ''));
const addable = computed(() => props.freeRepos.filter((repo) => !props.input.repos.includes(repo)));

function setSource(source: FlowSource) {
  emit('update', withSource(props.input, source, props.catalog));
}
function useProject(key: string) {
  const project = props.catalog.projects.find((p) => projectKey(p.owner, p.number) === key) ?? props.catalog.projects[0];
  if (project) setSource({ kind: 'project', owner: project.owner, number: project.number });
}
function useIssues(project: string) {
  const board = props.catalog.issue_boards.find((b) => b.project === project) ?? props.catalog.issue_boards[0];
  if (board) setSource({ kind: 'issues', project: board.project });
}
function addRepo(event: Event) {
  const select = event.target as HTMLSelectElement;
  if (select.value) emit('update', { ...props.input, repos: [...props.input.repos, select.value] });
  select.value = '';
}
const setProvider = (provider: string) => provider && emit('update', { ...props.input, provider });
const removeRepo = (repo: string) => emit('update', { ...props.input, repos: props.input.repos.filter((r) => r !== repo) });
</script>

<template>
  <div class="fs">
    <div class="ff-row">
      <span id="fs-source" class="uc-label">De dónde se lee el estado</span>
      <div class="seg fs__seg" role="group" aria-labelledby="fs-source">
        <button type="button" class="seg__btn" :aria-pressed="input.source.kind === 'issue_status'" data-test="source-status" @click="setSource({ kind: 'issue_status' })">Status del issue</button>
        <button v-if="catalog.issue_boards.length" type="button" class="seg__btn" :aria-pressed="input.source.kind === 'issues'" data-test="source-issues" @click="useIssues(currentIssues)">Board de issues</button>
        <button type="button" class="seg__btn" :aria-pressed="input.source.kind === 'project'" :disabled="!catalog.projects.length" data-test="source-project" @click="useProject(currentProject)">GitHub Project</button>
      </div>
      <p v-if="input.source.kind === 'issue_status'" class="ff-hint">Cinco columnas fijas, en un label <span class="mono">status:</span> de cada issue: nada que configurar en GitHub.</p>
      <p v-if="!catalog.projects.length" class="ff-hint">El runner no lee ningún Project todavía.</p>
    </div>

    <div v-if="input.source.kind === 'issues'" class="ff-row">
      <label class="uc-label" for="fs-issues">Board</label>
      <select id="fs-issues" class="ff-field fs__field" :value="currentIssues" @change="useIssues(($event.target as HTMLSelectElement).value)">
        <option v-for="b in catalog.issue_boards" :key="b.project" :value="b.project">{{ b.project }}</option>
      </select>
      <p class="ff-hint">Las columnas que declara su config, en labels de los issues.</p>
    </div>

    <div v-if="input.source.kind === 'project'" class="ff-row">
      <label class="uc-label" for="fs-project">Project</label>
      <select id="fs-project" class="ff-field fs__field" :value="currentProject" @change="useProject(($event.target as HTMLSelectElement).value)">
        <option v-for="p in catalog.projects" :key="projectKey(p.owner, p.number)" :value="projectKey(p.owner, p.number)">{{ p.title }}</option>
      </select>
      <p class="ff-hint">Las columnas salen de su campo Status.</p>
    </div>
    <p v-if="sourceChanged" class="fs__moved" role="status">Cambiaste la fuente: los agentes que no tenían columna ahí se movieron a la que les toca. Revísalos en el board.</p>

    <div class="ff-row">
      <span id="fs-repos" class="uc-label">Repos</span>
      <ul class="fs__repos" aria-labelledby="fs-repos">
        <li v-for="repo in input.repos" :key="repo" class="fs__repo">
          <span class="mono">{{ repo }}</span>
          <button type="button" class="fs__drop" :aria-label="`Quitar ${repo}`" @click="removeRepo(repo)">✕</button>
        </li>
      </ul>
      <label class="sr-only" for="fs-add">Sumar un repo</label>
      <select id="fs-add" class="ff-field fs__field" :disabled="!addable.length" data-test="add-repo" @change="addRepo">
        <option value="">{{ addable.length ? '+ Sumar un repo' : '— no quedan repos libres —' }}</option>
        <option v-for="repo in addable" :key="repo" :value="repo">{{ repo }}</option>
      </select>
      <p class="ff-hint">Un repo de otro flujo no aparece: el mismo cambio dispararía dos agentes.</p>
    </div>

    <div class="ff-row">
      <label class="uc-label" for="fs-provider">Dónde corren los agentes</label>
      <select id="fs-provider" class="ff-field fs__field" :value="input.provider ?? ''" data-test="flow-provider" @change="setProvider(($event.target as HTMLSelectElement).value)">
        <option v-if="!input.provider" value="" disabled>— elige uno —</option>
        <option v-for="provider in catalog.providers" :key="provider" :value="provider">{{ provider }}</option>
      </select>
      <p class="ff-hint">Por defecto, para cada agente; una tarjeta puede elegir otro.</p>
    </div>

    <div class="ff-row">
      <span id="fs-template" class="uc-label">Plantilla</span>
      <div class="seg fs__seg" role="group" aria-labelledby="fs-template">
        <button
          v-for="template in catalog.templates"
          :key="template.id"
          type="button"
          class="seg__btn"
          :aria-pressed="input.template === template.id"
          :title="template.description"
          @click="emit('update', withTemplate(input, template.id, catalog))"
        >
          {{ template.name }}
        </button>
      </div>
      <p class="ff-hint">{{ catalog.templates.find((t) => t.id === input.template)?.description }}. Cambiarla saca los agentes que no tiene; los que siguen conservan sus ajustes.</p>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.fs { display: flex; flex-direction: column; gap: 0.9rem; }
.fs__seg { max-width: 32rem; }
.fs__seg .seg__btn { min-height: var(--tap-h); }
.fs__field { max-width: 32rem; font-size: var(--fs-input); }
.fs__moved { margin: 0; padding: 0.5rem 0.75rem; border-radius: var(--radius); background: var(--yellow-bg); color: var(--fg); font-size: var(--fs-body-sm); }
.fs__repos { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 0.35rem; }
.fs__repo { display: inline-flex; align-items: center; gap: 0.25rem; padding-left: 0.6rem; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--panel-alt); font-size: var(--fs-body-sm); color: var(--fg); }
/* El ✕ mide 24px a la vista y amplía su blanco sin agrandar la fila (DESIGN_SYSTEM, «Grilla vs. blanco táctil»). */
.fs__drop { position: relative; width: 1.5rem; height: 1.5rem; border: 0; background: none; color: var(--fg-dim); cursor: pointer; }
.fs__drop::before { content: ''; position: absolute; inset: calc((1.5rem - var(--tap-h)) / 2) -0.4rem; }
.fs__drop:hover { color: var(--fg); }
</style>
