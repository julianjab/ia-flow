<script setup lang="ts">
import { computed } from 'vue';

// A qué repos se acota la pipeline (T45): ninguno tildado, de todos. Sólo para eventos de GitHub:
// el repo sale del evento crudo; con otro tipo los chips se apagan y se dice por qué.

const props = defineProps<{ repos: string[]; modelValue: string[]; on: string }>();
const emit = defineEmits<{ 'update:modelValue': [repos: string[]] }>();

const github = computed(() => props.on.startsWith('github.'));
const picked = (repo: string) => props.modelValue.includes(repo);
const summary = computed(() => (props.modelValue.length ? props.modelValue.join(', ') : 'todos'));

function toggle(repo: string) {
  emit('update:modelValue', picked(repo) ? props.modelValue.filter((r) => r !== repo) : [...props.modelValue, repo]);
}
</script>

<template>
  <div class="rp" data-test="repos-picker">
    <span class="uc-label">Repos <span class="rp__summary">· {{ github ? summary : 'todos' }}</span></span>
    <div class="ff-chips" role="group" aria-label="Repos">
      <button
        v-for="repo in repos"
        :key="repo"
        type="button"
        class="ff-chip ff-chip-mono"
        :class="{ 'ff-chip--on': picked(repo) }"
        :aria-pressed="picked(repo)"
        :disabled="!github"
        :data-test="`repo-${repo}`"
        @click="toggle(repo)"
      >
        <span class="ff-chip-check" aria-hidden="true">{{ picked(repo) ? '✓' : '' }}</span>{{ repo }}
      </button>
    </div>
    <p v-if="!github" class="ff-hint">Acotar a repos sólo vale para eventos de GitHub.</p>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.rp { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
.rp__summary { color: var(--fg-dim); font-weight: 400; }
.ff-chip:disabled { cursor: not-allowed; opacity: 0.55; }
.ff-chip { min-height: var(--tap-h); }
</style>
