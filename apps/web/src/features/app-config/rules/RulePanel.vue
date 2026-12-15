<script setup lang="ts">
import { provideScopeSavedSteps } from '../blocks/savedSteps';
import { computed, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import AppLogin from '../AppLogin.vue';
import RuleEditor from '../rule/RuleEditor.vue';
import StepEditor from '../step/StepEditor.vue';
import { useRuleStore } from '../ruleStore';
import { useAppConfigStore } from '../store';
import { scopeOfParams } from './scopeRoute';

// Una regla abierta (4a, 4b, 4c, 5 y 6) o uno de sus pasos (3, con `params.step`): carga el
// ámbito si hace falta y la regla (o una nueva). Ir de la regla a su paso y volver no la relee:
// el borrador sigue abierto.

const props = defineProps<{ params: Record<string, string>; back: string }>();
const app = useAppConfigStore();
const rules = useRuleStore();
const router = useRouter();
const scope = computed(() => scopeOfParams(props.params));
provideScopeSavedSteps();

watch(
  () => [scope.value, props.params.flow, app.token] as const,
  async ([s, flow, token]) => {
    if (!s || !flow || !token) return;
    if (app.installationId !== s.installationId || !app.installations) void app.openInstallation(s.installationId);
    const open = rules.draft && (rules.isNew ? flow === 'nueva' : rules.draft.id === flow);
    if (open && JSON.stringify(rules.scope) === JSON.stringify(s)) return;
    await rules.load(s);
    await rules.open(flow);
  },
  { immediate: true },
);

/** Dónde corre: el repo o el proyecto del ámbito. */
const runsIn = computed(() => {
  const s = scope.value;
  const summary = app.scopes?.find((candidate) => candidate.kind === s?.kind && candidate.id === s?.id);
  if (!summary) return s ? `${s.kind} ${s.id}` : '';
  return 'repo' in summary.board ? `${summary.board.owner}/${summary.board.repo}` : `${summary.board.owner} #${summary.board.number}`;
});

const stepIndex = computed(() => (props.params.step ? Number(props.params.step) - 1 : null));
const ruleParams = computed(() => {
  const { step: _, ...rest } = props.params;
  return rest;
});

async function onSaved(id: string) {
  if (props.params.flow !== id) await router.replace({ name: 'app-rule', params: { ...ruleParams.value, flow: id } });
}
</script>

<template>
  <div class="rule-panel">
    <AppLogin v-if="!app.token" :back="back" />
    <p v-else-if="!scope" class="ff-error" role="alert">✕ Esta dirección no es la de un ámbito.</p>
    <template v-else>
      <nav class="rule-panel__crumb" aria-label="Ruta">
        <RouterLink :to="{ name: 'app-rules', params: { inst: params.inst, kind: params.kind, scope: params.scope } }" class="link">
          Reglas
        </RouterLink>
        <span aria-hidden="true">›</span>
        <RouterLink v-if="stepIndex !== null" :to="{ name: 'app-rule', params: ruleParams }" class="link">
          {{ rules.isNew ? 'Nueva' : (rules.draft?.name ?? params.flow) }}
        </RouterLink>
        <span v-else>{{ rules.isNew ? 'Nueva' : (rules.draft?.name ?? params.flow) }}</span>
        <template v-if="stepIndex !== null">
          <span aria-hidden="true">›</span>
          <span>Paso {{ stepIndex + 1 }}</span>
        </template>
      </nav>
      <p v-if="!rules.draft && rules.error" class="ff-error" role="alert">✕ {{ rules.error }}</p>
      <div v-else-if="!rules.draft" class="rule-panel__loading" aria-busy="true">
        <span class="sr-only">cargando la regla</span>
        <div v-for="i in 3" :key="i" class="skeleton rule-panel__bone" aria-hidden="true" />
      </div>
      <StepEditor v-else-if="stepIndex !== null" :index="stepIndex" :runs-in="runsIn" @saved="onSaved" />
      <RuleEditor v-else :runs-in="runsIn" @saved="onSaved" />
    </template>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.rule-panel {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.rule-panel__crumb {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.rule-panel__crumb .link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap-h);
}
.rule-panel__loading {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.rule-panel__bone {
  height: 6rem;
  border-radius: var(--radius-lg);
}
</style>
