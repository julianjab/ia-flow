<script setup lang="ts">
import { ref } from 'vue';

// Una lista de labels como chips: cada uno con su ✕, y el campo del final suma uno con Enter,
// coma o al salir.

const props = defineProps<{ labels: string[]; label: string; readonly?: boolean }>();
const emit = defineEmits<{ update: [labels: string[]] }>();

const typed = ref('');
function commit() {
  const fresh = typed.value.split(',').map((part) => part.trim()).filter((part) => part && !props.labels.includes(part));
  typed.value = '';
  if (fresh.length) emit('update', [...props.labels, ...fresh]);
}
function key(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ',') {
    event.preventDefault();
    commit();
  } else if (event.key === 'Backspace' && !typed.value && props.labels.length) {
    emit('update', props.labels.slice(0, -1));
  }
}
</script>

<template>
  <div class="lc">
    <span class="uc-label lc__label">{{ label }}</span>
    <div class="lc__box">
      <span v-for="name in labels" :key="name" class="ff-chip ff-chip-mono lc__chip">
        {{ name }}
        <button v-if="!readonly" type="button" class="ff-drop" :aria-label="`Quitar ${name}`" @click="emit('update', labels.filter((l) => l !== name))">✕</button>
      </span>
      <input
        v-if="!readonly"
        v-model="typed"
        class="lc__input"
        :aria-label="`${label}: agregar un label`"
        :placeholder="labels.length ? '' : '— ninguno —'"
        @keydown="key"
        @blur="commit"
      />
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.lc { display: flex; flex-direction: column; gap: 0.2rem; flex: 1 1 12rem; min-width: 0; }
.lc__label { font-size: var(--fs-chrome); }
.lc__box {
  display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem; min-height: var(--tap-h); padding: 0.2rem 0.35rem;
  border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--panel-alt);
}
.lc__box:focus-within { border-color: var(--primary); }
.lc__chip { cursor: default; padding-right: 0.2ch; }
.lc__input { flex: 1 1 6rem; min-width: 4rem; height: var(--tap-h-sm); border: 0; background: none; color: var(--fg); font-family: var(--font-mono); font-size: var(--fs-input); }
.lc__input:focus { outline: none; }
</style>
