<script setup lang="ts">
import type { AppFlowRequest, AppScopeKind } from '@ia-flow/shared';
import { computed, ref } from 'vue';
import ConfirmDialog from '@/ui/ConfirmDialog.vue';
import { scopeTree } from '../model/scopeTree';
import { useAppConfigStore } from '../store';
import EnableFlowBlock from './EnableFlowBlock.vue';
import ScopeTree, { type ScopeAction } from './ScopeTree.vue';

// 1 · Ámbito de una instalación: el árbol de proyectos y repos, «Prender flujo» y lo que hacen sus
// filas. Apagar y «Volver al proyecto» piden confirmación: el segundo descarta el flujo propio.

const store = useAppConfigStore();

const tree = computed(() => (store.scopes && store.repos ? scopeTree(store.scopes, store.repos) : null));
const repoIds = computed(() => new Map((store.repos ?? []).map((r) => [r.full_name.toLowerCase(), r.id])));
const adding = ref(false);
const showEnable = computed(() => store.canAdmin && (adding.value || store.scopes?.length === 0));

interface Pending {
  title: string;
  message: string;
  confirm: string;
  run: () => Promise<boolean>;
}
const pending = ref<Pending | null>(null);

const flow = (scope: { kind: AppScopeKind; id: string }, body: AppFlowRequest) => store.setFlow(scope, body);
const repoBoard = (fullName: string) => {
  const [owner = '', repo = ''] = fullName.split('/');
  return { owner, repo };
};

function act(action: ScopeAction) {
  switch (action.type) {
    case 'enable-repo':
      void flow({ kind: 'repo', id: String(action.repoId) }, { enabled: true, board: repoBoard(action.fullName) });
      return;
    case 'separate':
      void flow({ kind: 'repo', id: String(action.repoId) }, { enabled: true, board: repoBoard(action.fullName) });
      return;
    case 'return':
      pending.value = {
        title: `Volver al proyecto`,
        message: `El flujo de ${action.project} vuelve a correr en ${action.fullName}, y se descartan los cambios propios del repo.`,
        confirm: 'Volver al proyecto',
        run: () => flow({ kind: 'repo', id: action.id }, { enabled: false }),
      };
      return;
    case 'disable':
      pending.value = {
        title: `Apagar el flujo de ${action.name}`,
        message: `El flujo deja de correr en ${action.name}. Sus reglas se guardan: al prenderlo, vuelven.`,
        confirm: 'Apagar',
        run: () => flow({ kind: action.kind, id: action.id }, { enabled: false }),
      };
      return;
  }
}

async function confirm() {
  const current = pending.value;
  pending.value = null;
  if (current) await current.run();
}

async function enable(scope: { kind: AppScopeKind; id: string }, body: AppFlowRequest) {
  if (await flow(scope, body)) adding.value = false;
}
</script>

<template>
  <div class="scopes">
    <div class="section-header scopes__head">
      <div class="section-head-text">
        <h2 class="scopes__title">Ámbitos</h2>
      </div>
      <div class="section-head-actions">
        <span v-if="!store.canAdmin && store.installation" class="scopes__ro" data-test="read-only">Sólo lectura</span>
        <button
          v-if="store.canAdmin && !showEnable"
          type="button"
          class="btn"
          data-test="add-flow"
          @click="adding = true"
        >
          + Flujo
        </button>
      </div>
    </div>

    <p v-if="store.error" class="ff-error" role="alert">
      ✕ {{ store.error }}
      <button type="button" class="btn btn--ghost" @click="store.installationId && store.openInstallation(store.installationId)">
        Reintentar
      </button>
    </p>

    <EnableFlowBlock
      v-if="showEnable && store.installation && tree"
      :installation="store.installation"
      :repos="tree.idle"
      :busy="store.busy"
      @enable="enable"
    />

    <div v-if="!tree" class="scopes__loading" aria-busy="true">
      <span class="sr-only">cargando los ámbitos</span>
      <div v-for="i in 3" :key="i" class="skeleton scopes__bone" aria-hidden="true" />
    </div>
    <ScopeTree
      v-else
      :installation-id="store.installationId ?? 0"
      :tree="tree"
      :repo-ids="repoIds"
      :can-admin="store.canAdmin"
      :busy="store.busy"
      @act="act"
    />

    <ConfirmDialog
      :open="pending !== null"
      :title="pending?.title"
      :message="pending?.message ?? ''"
      :confirm-label="pending?.confirm"
      danger
      @confirm="confirm"
      @cancel="pending = null"
    />
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.scopes {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.scopes__head {
  margin-bottom: 0;
}
.scopes__title {
  margin: 0;
  font-size: var(--fs-num);
}
.scopes__ro {
  padding: 0 0.5rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--fg-dim);
  font-size: var(--fs-chrome);
  line-height: var(--row-h);
}
.scopes .btn {
  min-height: var(--tap-h);
}
.scopes__loading {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.scopes__bone {
  height: 3rem;
  border-radius: var(--radius);
}
</style>
