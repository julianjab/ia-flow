<script setup lang="ts">
import type { CardAgent, FlowModel } from '@ia-flow/shared';
import { computed } from 'vue';

// Dónde corre el agente: un provider del runner, o el que el flujo da por defecto, y el modelo.
// Uno que elige según la task (`providers` con condiciones) se ve y se edita en la config.

const props = defineProps<{ agent: CardAgent; providers: string[]; orgProvider?: string; models: FlowModel[] }>();
const emit = defineEmits<{ update: [agent: CardAgent] }>();

const model = computed(() => props.agent.where.providerConfig?.model as string | undefined);
const conditional = computed(() => props.agent.runsWhere === 'conditional');

function setProvider(value: string) {
  const { provider: _old, ...rest } = props.agent.where;
  const where = value ? { ...rest, provider: value } : rest;
  emit('update', { ...props.agent, where, runsWhere: value || where.providerConfig ? 'simple' : 'default' });
}
function setModel(id: string) {
  const providerConfig = { ...props.agent.where.providerConfig, model: id };
  emit('update', { ...props.agent, where: { ...props.agent.where, providerConfig }, runsWhere: 'simple' });
}
</script>

<template>
  <div class="cwh">
    <p v-if="conditional" class="ff-hint">Elige dónde correr según la task ({{ agent.where.providers?.length ?? 0 }} opciones): se edita en la config.</p>
    <template v-else>
      <div class="ff-row">
        <label class="uc-label" for="cwh-provider">Host</label>
        <select id="cwh-provider" class="ff-field cwh__field" :value="agent.where.provider ?? ''" data-test="card-provider" @change="setProvider(($event.target as HTMLSelectElement).value)">
          <option value="">{{ orgProvider ? `Por defecto · ${orgProvider}` : '— sin provider por defecto —' }}</option>
          <option v-for="provider in providers" :key="provider" :value="provider">{{ provider }}</option>
        </select>
      </div>
      <div class="ff-row">
        <span id="cwh-model" class="uc-label">Modelo</span>
        <div class="seg" role="group" aria-labelledby="cwh-model">
          <button
            v-for="option in models"
            :key="option.id"
            type="button"
            class="seg__btn cwh__model"
            :aria-pressed="model === option.id"
            :title="option.note"
            @click="setModel(option.id)"
          >
            {{ option.name }}
          </button>
        </div>
        <p v-if="!model" class="ff-hint">Sin elegir, usa el modelo de su host.</p>
      </div>
    </template>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.cwh { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.cwh__field { height: var(--tap-h); font-size: var(--fs-input); }
.cwh__model { min-height: var(--tap-h); }
</style>
