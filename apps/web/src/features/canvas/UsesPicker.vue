<script setup lang="ts">
import type { SavedCondition } from '@ia-flow/shared';

// Las condiciones guardadas que la pipeline usa antes de su `when` («usa: No es eco»), cada una
// una fila que se prende. Lo propuesto (lo que todavía no corre) se ve debajo, deshabilitado.

const props = defineProps<{ conditions: SavedCondition[]; modelValue: string[] }>();
const emit = defineEmits<{ 'update:modelValue': [uses: string[]] }>();

function toggle(id: string, on: boolean) {
  const rest = props.modelValue.filter((use) => use !== id);
  emit('update:modelValue', on ? [...rest, id] : rest);
}
</script>

<template>
  <ul class="up">
    <li v-for="condition in conditions" :key="condition.id" class="up__item">
      <label class="ff-check up__row">
        <input
          type="checkbox"
          :checked="modelValue.includes(condition.id)"
          :data-test="`uses-${condition.id}`"
          @change="toggle(condition.id, ($event.target as HTMLInputElement).checked)"
        />
        <span>usa: <strong class="up__name">{{ condition.name }}</strong></span>
      </label>
      <p class="ff-hint up__desc">{{ condition.description }}</p>
      <template v-for="branch in condition.proposed" :key="branch.label">
        <label class="ff-check up__row up__row--proposed" data-test="proposed">
          <input type="checkbox" disabled />
          <span>{{ branch.label }} <span class="up__tag">Propuesta</span></span>
        </label>
        <p class="ff-hint up__desc up__desc--proposed">{{ branch.detail }}</p>
      </template>
    </li>
  </ul>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.up { display: flex; flex-direction: column; gap: 0.5rem; margin: 0; padding: 0; list-style: none; }
.up__item { display: flex; flex-direction: column; gap: 0.1rem; }
.up__row { min-height: var(--tap-h); color: var(--fg); }
.up__name { font-weight: 600; }
.up__row--proposed { padding-left: 1.5rem; color: var(--fg-dim); cursor: not-allowed; }
.up__desc { padding-left: 1.5rem; }
.up__desc--proposed { padding-left: 3rem; }
.up__tag { margin-left: 0.4ch; padding: 0 0.5ch; border: 1px solid var(--border); border-radius: var(--radius-sm); font-size: var(--fs-micro); line-height: var(--row-h); }
</style>
