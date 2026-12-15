<script setup lang="ts">
import type { BlockKind } from '@ia-flow/shared';
import { computed, ref, watch } from 'vue';
import { stringify } from 'yaml';
import BottomSheet from '@/ui/BottomSheet.vue';
import DiffBlock from '@/ui/DiffBlock.vue';
import { lineDiff, plainChanges } from '../model/plain';
import { useRuleStore } from '../ruleStore';
import ConflictCard from './ConflictCard.vue';
import PlainDiff from './PlainDiff.vue';
import ProblemList from './ProblemList.vue';

// 7 · Guardar <regla>: qué cambia (En llano / YAML), lo que el runner encuentra al validarla (hay
// que arreglarlo para activarla), y Guardar y activar o Guardar sin activar. Un 409 muestra el
// conflicto. `extra` son los bloques que se guardan con la regla (el agente de un paso).

type Block = { kind: BlockKind; id: string; doc: Record<string, unknown> };

const props = withDefaults(defineProps<{ open: boolean; extra?: Block[] }>(), {
  extra: () => [],
});
const emit = defineEmits<{ close: []; saved: [id: string]; go: [anchor: string]; reopen: [] }>();

const rules = useRuleStore();
const view = ref<'plain' | 'yaml'>('plain');
const checking = ref(false);
const ok = ref(false);

const title = computed(() => `Guardar «${String(rules.draft?.name || rules.draft?.id || 'la regla')}»`);
const changes = computed(() => (rules.draft ? plainChanges(rules.original, rules.draft) : []));
const yaml = computed(() =>
  lineDiff(rules.original ? stringify(rules.original) : '', rules.draft ? stringify(rules.draft) : ''),
);
const errors = computed(() => rules.problems.filter((p) => p.severity === 'error'));
/** Hay algo que guardar: la regla, o un bloque que se guarda con ella. */
const changed = computed(() => rules.dirty || props.extra.length > 0);

watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    checking.value = true;
    ok.value = await rules.check(props.extra.map((b) => ({ op: 'put' as const, ...b })));
    checking.value = false;
  },
);

async function save(activate: boolean) {
  if (await rules.save(activate, props.extra)) emit('saved', rules.draft?.id ?? '');
}
</script>

<template>
  <BottomSheet :open="open" :title="title" @close="emit('close')">
    <div class="save">
      <div class="seg save__view" role="radiogroup" aria-label="Cómo ver los cambios">
        <button type="button" class="seg__btn" role="radio" :aria-checked="view === 'plain'" :aria-pressed="view === 'plain'" @click="view = 'plain'">En llano</button>
        <button type="button" class="seg__btn" role="radio" :aria-checked="view === 'yaml'" :aria-pressed="view === 'yaml'" @click="view = 'yaml'">YAML</button>
      </div>
      <PlainDiff v-if="view === 'plain'" :changes="changes" />
      <DiffBlock v-else :lines="yaml" label="La regla guardada (−) contra la tuya (+)" />

      <p v-if="extra.length > 0" class="save__note">
        También se guarda {{ extra.map((b) => `${b.kind}/${b.id}`).join(', ') }}: el cambio vale en todo el ámbito.
      </p>
      <p v-if="rules.waitingRuns > 0" class="save__note" data-test="waiting">
        {{ rules.waitingRuns }} {{ rules.waitingRuns === 1 ? 'ejecución espera' : 'ejecuciones esperan' }} en flujos de
        este ámbito: si la regla cambia de forma, no podrán seguir donde quedaron.
      </p>
      <p v-if="checking" class="save__note" aria-live="polite">Revisando la regla…</p>
      <ProblemList :problems="errors" @go="(anchor) => emit('go', anchor)" />
      <ConflictCard
        v-if="rules.conflict && rules.draft"
        :theirs="rules.theirs"
        :mine="rules.draft"
        @compare="rules.loadTheirs"
        @reopen="emit('reopen')"
      />
      <p v-if="rules.error" class="ff-error" role="alert">✕ {{ rules.error }}</p>

      <div class="save__actions">
        <button
          type="button"
          class="btn"
          :disabled="rules.saving || !changed"
          data-test="save-inactive"
          @click="save(false)"
        >
          Guardar sin activar
        </button>
        <button
          type="button"
          class="btn btn--primary"
          :disabled="rules.saving || checking || !ok || !changed"
          data-test="save-active"
          @click="save(true)"
        >
          {{ rules.saving ? 'Guardando…' : 'Guardar y activar' }}
        </button>
      </div>
      <p class="save__note">Al guardar, la regla corre desde el siguiente aviso.</p>
    </div>
  </BottomSheet>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.save {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}
.save__view {
  max-width: 16rem;
}
.save__view .seg__btn {
  min-height: var(--tap-h);
}
.save__note {
  margin: 0;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.save__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.5rem;
}
.save__actions .btn {
  min-height: var(--tap-h-lg);
}
</style>
