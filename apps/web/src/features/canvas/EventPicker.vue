<script setup lang="ts">
import type { EventTypeInfo } from '@ia-flow/shared';
import { computed, ref, watch } from 'vue';
import { originText } from '@/features/canvas/labels';

// El tipo de evento que dispara la pipeline: un combobox que filtra los tipos del runner por lo
// escrito y dice de dónde sale cada uno (llegó, declarado, conocido) y cuántas muestras tiene. La
// lista va debajo, en el flujo (R6): con el teclado virtual arriba, un popover quedaría tapado.

const props = defineProps<{ types: EventTypeInfo[]; modelValue: string }>();
const emit = defineEmits<{ 'update:modelValue': [type: string] }>();

const query = ref(props.modelValue);
const open = ref(false);
const active = ref(0);
watch(
  () => props.modelValue,
  (type) => {
    if (!open.value) query.value = type;
  },
);

const matches = computed(() => {
  const q = open.value && query.value !== props.modelValue ? query.value.trim().toLowerCase() : '';
  const list = q ? props.types.filter((t) => `${t.type} ${t.label ?? ''}`.toLowerCase().includes(q)) : props.types;
  return list.slice(0, 40);
});
const chosen = computed(() => props.types.find((t) => t.type === props.modelValue));

function pick(type: EventTypeInfo) {
  emit('update:modelValue', type.type);
  query.value = type.type;
  open.value = false;
}
function onInput(event: Event) {
  query.value = (event.target as HTMLInputElement).value;
  open.value = true;
  active.value = 0;
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    open.value = true;
    const step = event.key === 'ArrowDown' ? 1 : -1;
    active.value = Math.max(0, Math.min(matches.value.length - 1, active.value + step));
  } else if (event.key === 'Enter' && open.value && matches.value[active.value]) {
    event.preventDefault();
    pick(matches.value[active.value] as EventTypeInfo);
  } else if (event.key === 'Escape') {
    open.value = false;
    query.value = props.modelValue;
  }
}
function close() {
  open.value = false;
  query.value = props.modelValue;
}
</script>

<template>
  <div class="ep">
    <label class="uc-label" for="ep-input">Evento</label>
    <input
      id="ep-input"
      class="ff-field ep__input ff-mono"
      role="combobox"
      aria-autocomplete="list"
      aria-controls="ep-list"
      :aria-expanded="open"
      :aria-activedescendant="open && matches[active] ? `ep-opt-${active}` : undefined"
      :value="query"
      placeholder="github.issue_comment"
      autocomplete="off"
      data-test="event-input"
      @focus="open = true"
      @input="onInput"
      @keydown="onKey"
      @blur="close"
    />
    <p v-if="chosen && !open" class="ff-hint">{{ chosen.label ? `${chosen.label} · ` : '' }}{{ originText(chosen) }}</p>
    <ul v-if="open" id="ep-list" class="ep__list" role="listbox" aria-label="Tipos de evento">
      <li v-if="!matches.length" class="ep__none">Ningún tipo coincide.</li>
      <li
        v-for="(type, index) in matches"
        :id="`ep-opt-${index}`"
        :key="type.type"
        class="ep__opt"
        :class="{ 'ep__opt--active': index === active }"
        role="option"
        :aria-selected="type.type === modelValue"
        :data-test="`event-${type.type}`"
        @pointerdown.prevent
        @mousedown.prevent
        @click="pick(type)"
      >
        <span class="ff-mono ep__type">{{ type.type }}</span>
        <span class="ep__meta">{{ type.label ? `${type.label} · ` : '' }}{{ originText(type) }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.ep { display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; }
.ep__input { font-size: var(--fs-input); }
.ep__list { display: flex; flex-direction: column; max-height: 20rem; overflow-y: auto; margin: 0; padding: 0.25rem; list-style: none; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--panel-alt); }
.ep__opt { display: flex; flex-direction: column; justify-content: center; min-height: var(--tap-h); padding: 0.25rem 0.75ch; border-radius: var(--radius-sm); cursor: pointer; min-width: 0; }
.ep__opt:hover, .ep__opt--active { background: var(--panel-hi); }
.ep__opt[aria-selected='true'] .ep__type { color: var(--fg); font-weight: 600; }
.ep__type { color: var(--fg-mute); font-size: var(--fs-body-sm); overflow-wrap: anywhere; }
.ep__meta { color: var(--fg-dim); font-size: var(--fs-micro); }
.ep__none { padding: 0.5rem 0.75ch; color: var(--fg-dim); font-size: var(--fs-body-sm); }
</style>
