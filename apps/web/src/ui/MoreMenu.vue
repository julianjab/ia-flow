<script lang="ts">
export interface MenuItem {
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
}
</script>

<script setup lang="ts">
import { nextTick, ref } from 'vue';

// Un botón «…» con acciones secundarias (quitar, mover, cambiar de tipo). El menú se abre pegado
// al botón, hacia abajo o, en una barra al pie, hacia arriba (`up`). Se cierra al elegir, con
// Escape o al salir el foco.

withDefaults(defineProps<{ items: MenuItem[]; label: string; up?: boolean }>(), { up: false });
const emit = defineEmits<{ pick: [id: string] }>();

const open = ref(false);
const root = ref<HTMLElement | null>(null);
const button = ref<HTMLButtonElement | null>(null);

async function toggle() {
  open.value = !open.value;
  if (open.value) {
    await nextTick();
    root.value?.querySelector<HTMLButtonElement>('.mm__item:not(:disabled)')?.focus();
  }
}
function pick(item: MenuItem) {
  if (item.disabled) return;
  open.value = false;
  button.value?.focus();
  emit('pick', item.id);
}
function onKey(event: KeyboardEvent) {
  if (!open.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    open.value = false;
    button.value?.focus();
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const items = [...(root.value?.querySelectorAll<HTMLButtonElement>('.mm__item:not(:disabled)') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  }
}
function onFocusOut(event: FocusEvent) {
  const next = event.relatedTarget as Node | null;
  if (!(next && root.value?.contains(next))) open.value = false;
}
</script>

<template>
  <div ref="root" class="mm" @keydown="onKey" @focusout="onFocusOut">
    <button
      ref="button"
      type="button"
      class="mm__btn"
      :aria-label="label"
      aria-haspopup="menu"
      :aria-expanded="open"
      data-test="more"
      @click="toggle"
    >
      …
    </button>
    <ul v-if="open" class="mm__menu" :class="{ 'mm__menu--up': up }" role="menu" :aria-label="label">
      <li v-for="item in items" :key="item.id" role="none">
        <button
          type="button"
          role="menuitem"
          class="mm__item"
          :class="{ 'mm__item--danger': item.danger }"
          :disabled="item.disabled"
          :data-test="`more-${item.id}`"
          @click="pick(item)"
        >
          {{ item.label }}
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.mm { position: relative; flex: none; }
.mm__btn {
  display: grid; place-items: center; width: var(--tap-h); height: var(--tap-h); padding: 0; border: 1px solid var(--border-hi);
  border-radius: var(--radius); background: var(--panel); color: var(--fg); font: inherit; font-size: 1.1rem; line-height: 1; cursor: pointer;
}
.mm__btn:hover { background: var(--panel-hi); }
.mm__btn:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.mm__menu {
  position: absolute; top: calc(100% + 4px); right: 0; z-index: 20; display: flex; flex-direction: column; gap: 2px; min-width: 12rem; margin: 0;
  padding: 4px; list-style: none; border: 1px solid var(--border-hi); border-radius: var(--radius); background: var(--panel); box-shadow: var(--shadow-float, none);
}
.mm__menu--up { top: auto; bottom: calc(100% + 4px); }
.mm__item {
  display: flex; align-items: center; width: 100%; min-height: var(--tap-h); padding: 0 0.75rem; border: 0; border-radius: var(--radius-sm);
  background: none; color: var(--fg); font: inherit; font-size: var(--fs-body-sm); text-align: left; white-space: nowrap; cursor: pointer;
}
.mm__item:hover, .mm__item:focus-visible { background: var(--panel-hi); outline: none; }
.mm__item:disabled { color: var(--fg-dim); cursor: not-allowed; background: none; }
.mm__item--danger { color: var(--danger); }
</style>
