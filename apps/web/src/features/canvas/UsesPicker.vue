<script setup lang="ts">
import type { SavedCondition } from '@ia-flow/shared';
import { ref } from 'vue';
import { whenText } from '@/features/canvas/labels';

// Las condiciones guardadas que la pipeline usa antes de su `when` («usa: No es eco ▸»): una fila
// compacta que se prende y se despliega. Adentro, qué pide, con qué login se prueba, sus límites
// conocidos y lo propuesto (lo que todavía no corre), sin control.

const props = defineProps<{ conditions: SavedCondition[]; modelValue: string[]; bot: string }>();
const emit = defineEmits<{ 'update:modelValue': [uses: string[]] }>();

const open = ref<string | null>(null);

function toggle(id: string, on: boolean) {
  const rest = props.modelValue.filter((use) => use !== id);
  emit('update:modelValue', on ? [...rest, id] : rest);
}
</script>

<template>
  <ul class="up">
    <li v-for="condition in conditions" :key="condition.id" class="up__item" :class="{ 'up__item--off': !modelValue.includes(condition.id) }">
      <div class="up__row">
        <input
          class="up__check"
          type="checkbox"
          :checked="modelValue.includes(condition.id)"
          :aria-label="`Usar ${condition.name}`"
          :data-test="`uses-${condition.id}`"
          @change="toggle(condition.id, ($event.target as HTMLInputElement).checked)"
        />
        <button
          type="button"
          class="up__open"
          :aria-expanded="open === condition.id"
          :data-test="`uses-open-${condition.id}`"
          @click="open = open === condition.id ? null : condition.id"
        >
          <span class="up__use">usa:</span>
          <span class="up__name">{{ condition.name }}</span>
          <span class="up__caret" aria-hidden="true">{{ open === condition.id ? '▾' : '▸' }}</span>
        </button>
      </div>
      <div v-if="open === condition.id" class="up__more">
        <p class="up__p">{{ condition.description }}</p>
        <p class="up__p up__mono">{{ whenText(condition.when) }}</p>
        <p class="up__p">Se prueba con el login <span class="up__mono">{{ bot }}</span>.</p>
        <p v-for="caveat in condition.caveats" :key="caveat" class="up__p up__proposed" data-test="caveat">
          <span class="iaf-tag">Límite</span>
          <span>{{ caveat }}</span>
        </p>
        <p v-for="branch in condition.proposed" :key="branch.label" class="up__p up__proposed" data-test="proposed">
          <span class="iaf-tag iaf-tag--propuesta">Propuesta</span>
          <span>{{ branch.label }} · {{ branch.detail }}</span>
        </p>
      </div>
    </li>
  </ul>
</template>

<style scoped>
.up { display: flex; flex-direction: column; gap: 0.35rem; margin: 0; padding: 0; list-style: none; min-width: 0; }
.up__item { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.up__row { display: flex; align-items: center; gap: 0.25rem; min-height: var(--tap-h); padding-left: 0.75rem; }
.up__check { flex: none; width: 1.1rem; height: 1.1rem; margin: 0; accent-color: var(--primary); cursor: pointer; }
.up__open {
  display: flex; flex: 1 1 auto; align-items: center; gap: 0.5ch; min-width: 0; min-height: var(--tap-h); padding: 0 0.75rem 0 0.5rem;
  border: 0; background: none; color: var(--fg); font: inherit; font-size: var(--fs-body-sm); text-align: left; cursor: pointer;
}
.up__use { color: var(--fg-dim); }
.up__name { font-family: var(--font-mono); font-weight: 600; }
.up__item--off .up__name { color: var(--fg-dim); font-weight: 400; }
.up__caret { margin-left: auto; color: var(--fg-dim); }
.up__more { display: flex; flex-direction: column; gap: 0.35rem; padding: 0 0.75rem 0.75rem 2.35rem; }
.up__p { margin: 0; color: var(--fg-mute); font-size: var(--fs-body-sm); overflow-wrap: anywhere; }
.up__mono { font-family: var(--font-mono); font-size: var(--fs-chrome); }
.up__proposed { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5ch; color: var(--fg-dim); }
</style>
