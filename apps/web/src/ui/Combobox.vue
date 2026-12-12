<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { type ComboOption, filterOptions, groupOptions, highlight } from '@/ui/combobox';

// Un selector que se filtra al escribir, en vez del select nativo: cerrado muestra lo elegido
// (título y su línea de abajo); abierto, ese mismo campo es el buscador y el menú va DEBAJO y en
// el flujo (R6: con el teclado virtual arriba, un popover quedaría tapado), con filas de dos
// líneas agrupadas.
// `free`: lo escrito también vale aunque no esté en la lista («Usar "x"»).

const props = withDefaults(
  defineProps<{
    options: readonly ComboOption[];
    modelValue: string;
    label: string;
    id?: string;
    placeholder?: string;
    free?: boolean;
    searchable?: boolean;
    disabled?: boolean;
    /** El valor se dice en mono (una ruta, un id). */
    mono?: boolean;
    /** Lo que se ve cerrado cuando no hay nada elegido. */
    empty?: string;
  }>(),
  { id: undefined, placeholder: 'Buscar…', free: false, searchable: true, disabled: false, mono: false, empty: '— elegí uno —' },
);
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const open = ref(false);
const query = ref('');
const active = ref(0);
const root = ref<HTMLElement | null>(null);
const search = ref<HTMLInputElement | null>(null);
const box = ref<HTMLButtonElement | null>(null);
const listId = `cb-${Math.random().toString(36).slice(2, 9)}`;

const chosen = computed(() => props.options.find((option) => option.value === props.modelValue));
const matches = computed(() => filterOptions(props.options, query.value));
const offerFree = computed(() => {
  const typed = query.value.trim();
  return props.free && typed !== '' && !props.options.some((option) => option.value === typed);
});
/** Las filas que se recorren con ↑/↓, en el orden en que se ven. */
const rows = computed<ComboOption[]>(() => {
  const listed = groupOptions(matches.value).flatMap((group) => group.options);
  // Lo escrito va al final: Enter con algo a medio escribir elige lo primero que coincide.
  return offerFree.value ? [...listed, { value: query.value.trim(), title: `Usar «${query.value.trim()}»` }] : listed;
});
const groups = computed(() => groupOptions(matches.value));
const indexOf = (option: ComboOption) => rows.value.indexOf(option);

watch(query, () => {
  active.value = Math.max(0, rows.value.findIndex((row) => !row.disabled));
});

/** Al abrir, el campo (que tiene el foco) se cambia por el input: el navegador avisa que el foco
 *  salió y eso no tiene que cerrarlo. */
let swapping = false;
async function show() {
  if (props.disabled || open.value) return;
  swapping = true;
  open.value = true;
  query.value = '';
  active.value = Math.max(0, rows.value.findIndex((row) => row.value === props.modelValue));
  await nextTick();
  if (props.searchable) search.value?.focus();
  swapping = false;
  root.value?.querySelector('.cb__opt.is-active')?.scrollIntoView?.({ block: 'nearest' });
}
async function hide(refocus = false) {
  open.value = false;
  query.value = '';
  if (!refocus) return;
  await nextTick();
  box.value?.focus();
}
function pick(option: ComboOption) {
  if (option.disabled) return;
  if (option.value !== props.modelValue) emit('update:modelValue', option.value);
  hide(true);
}
function move(step: number) {
  const list = rows.value;
  let next = active.value;
  for (let i = 0; i < list.length; i++) {
    next = Math.max(0, Math.min(list.length - 1, next + step));
    if (!list[next]?.disabled) break;
  }
  active.value = next;
  nextTick(() => root.value?.querySelector('.cb__opt.is-active')?.scrollIntoView?.({ block: 'nearest' }));
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!open.value) return void show();
    move(event.key === 'ArrowDown' ? 1 : -1);
  } else if (event.key === 'Enter') {
    if (!open.value) return;
    event.preventDefault();
    const row = rows.value[active.value];
    if (row) pick(row);
  } else if (event.key === 'Escape' && open.value) {
    event.preventDefault();
    hide(true);
  }
}
/** Se cierra cuando el foco sale del control entero (no al pasar del campo al buscador). */
function onFocusOut(event: FocusEvent) {
  if (swapping) return;
  const next = event.relatedTarget as Node | null;
  if (open.value && !(next && root.value?.contains(next))) hide();
}
</script>

<template>
  <div ref="root" class="cb" :class="{ 'cb--open': open }" @keydown="onKey" @focusout="onFocusOut">
    <!-- Abierto y con búsqueda, el propio campo es el input (un solo control, como el combobox
         del DS); cerrado, muestra lo elegido en dos líneas. -->
    <input
      v-if="open && searchable"
      :id="id"
      ref="search"
      v-model="query"
      class="cb__box cb__input"
      :class="{ cb__mono: mono }"
      type="text"
      role="combobox"
      aria-autocomplete="list"
      :aria-label="label"
      :aria-controls="listId"
      aria-expanded="true"
      :aria-activedescendant="rows[active] ? `${listId}-${active}` : undefined"
      :placeholder="chosen?.title ?? placeholder"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      enterkeyhint="done"
      data-test="combobox-search"
    />
    <button
      v-else
      :id="id"
      ref="box"
      type="button"
      class="cb__box"
      :class="{ 'cb__box--two': chosen && (chosen.keep || chosen.rest || chosen.chip) }"
      :aria-label="label"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="open ? listId : undefined"
      :disabled="disabled"
      data-test="combobox"
      @click="open ? hide() : show()"
    >
      <span class="cb__body">
        <span class="cb__value" :class="{ cb__mono: mono, 'cb__value--empty': !modelValue }">{{ chosen?.title ?? (modelValue || empty) }}</span>
        <span v-if="chosen && (chosen.keep || chosen.rest || chosen.chip)" class="cb__sub">
          <span v-if="chosen.chip" class="cb__chip">{{ chosen.chip }}</span>
          <span v-if="chosen.keep" class="cb__keep">{{ chosen.keep }}</span>
          <span v-if="chosen.rest" class="cb__rest">{{ chosen.rest }}</span>
        </span>
      </span>
      <span class="cb__caret" aria-hidden="true">▾</span>
    </button>

    <div v-if="open" class="cb__menu">
      <ul :id="listId" class="cb__list" role="listbox" :aria-label="label">
        <li v-if="!rows.length" class="cb__none" role="none">{{ query ? 'Nada coincide.' : 'No hay opciones.' }}</li>
        <template v-for="group in groups" :key="group.name ?? ''">
          <li v-if="group.name" class="cb__group" role="presentation">{{ group.name }}</li>
          <li v-for="option in group.options" :key="option.value" role="none">
            <button
              :id="`${listId}-${indexOf(option)}`"
              type="button"
              role="option"
              class="cb__opt"
              :class="{
                'cb__opt--two': option.keep || option.rest || option.chip,
                'is-active': indexOf(option) === active,
                'is-selected': option.value === modelValue,
                'is-disabled': option.disabled,
              }"
              :aria-selected="option.value === modelValue"
              :aria-disabled="option.disabled || undefined"
              tabindex="-1"
              :data-test="`option-${option.value}`"
              @mousedown.prevent
              @click="pick(option)"
            >
              <span class="cb__body">
                <span class="cb__title" :class="{ 'cb__mono': mono }">
                  <template v-for="(part, i) in highlight(option.title, query)" :key="i"><mark v-if="part.hit">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template>
                </span>
                <span v-if="option.keep || option.rest || option.chip" class="cb__sub">
                  <span v-if="option.chip" class="cb__chip">{{ option.chip }}</span>
                  <span v-if="option.keep" class="cb__keep">{{ option.keep }}</span>
                  <span v-if="option.rest" class="cb__rest">{{ option.rest }}</span>
                </span>
              </span>
              <span class="cb__check" aria-hidden="true">✓</span>
            </button>
          </li>
        </template>
        <li v-if="offerFree" role="none">
          <button
            :id="`${listId}-${rows.length - 1}`"
            type="button"
            role="option"
            class="cb__opt cb__opt--free"
            :class="{ 'is-active': active === rows.length - 1 }"
            :aria-selected="false"
            tabindex="-1"
            data-test="combobox-free"
            @mousedown.prevent
            @click="pick(rows[rows.length - 1] as ComboOption)"
          >
            Usar «<span class="cb__mono">{{ query.trim() }}</span>»
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.cb { display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; }
.cb__box {
  display: flex; align-items: center; gap: 0.5rem; width: 100%; min-width: 0; min-height: var(--tap-h); padding: 0 0.75ch;
  border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--panel); color: var(--fg);
  font: inherit; font-size: var(--fs-input); text-align: left; cursor: pointer;
}
.cb__box:focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }
.cb__box:disabled { color: var(--fg-dim); cursor: not-allowed; }
.cb--open .cb__box { border-color: var(--primary); }
.cb__box--two { min-height: calc(var(--tap-h) + 1rem); padding-top: 0.3rem; padding-bottom: 0.3rem; }
.cb__input { cursor: text; border-color: var(--primary); outline: none; }
.cb__input::placeholder { color: var(--fg-dim); }
.cb__value { display: block; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cb__value--empty { color: var(--fg-dim); }
.cb__caret { flex: none; margin-left: auto; color: var(--fg-dim); }

.cb__box > .cb__body { flex: 1 1 auto; }
.cb__menu { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--panel-alt); overflow: hidden; }
.cb__list { display: flex; flex-direction: column; gap: 2px; max-height: 20rem; margin: 0; padding: 0.25rem; overflow-y: auto; list-style: none; }
.cb__group { position: sticky; top: -0.25rem; z-index: 1; margin: 0 -0.25rem; padding: 0.5rem calc(0.75ch + 0.25rem) 0.2rem; background: var(--panel-alt); color: var(--fg-dim); font-size: var(--fs-micro); }
.cb__opt {
  position: relative; display: flex; align-items: center; gap: 0.5rem; width: 100%; min-width: 0; min-height: var(--tap-h); padding: 0.3rem 0.75ch;
  border: 0; border-radius: var(--radius-sm); background: none; color: var(--fg); font: inherit; text-align: left; cursor: pointer;
}
.cb__opt--two { min-height: calc(var(--tap-h) + 0.75rem); }
.cb__opt:hover { background: var(--panel-hi); }
.cb__opt.is-active { background: var(--panel-hi); }
.cb__opt.is-active::before { content: ''; position: absolute; left: 0; top: 0.5rem; bottom: 0.5rem; width: 3px; border-radius: 2px; background: var(--primary); }
.cb__opt.is-selected .cb__title { color: var(--primary); }
.cb__opt.is-active .cb__chip, .cb__opt:hover .cb__chip { background: var(--panel-alt); }
.cb__opt.is-disabled { opacity: 0.45; cursor: not-allowed; background: none; }
.cb__opt.is-disabled::before { display: none; }
.cb__opt--free { color: var(--primary); font-size: var(--fs-body-sm); }
.cb__body { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
.cb__title { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: var(--fs-body-sm); }
.cb__title mark { background: none; color: var(--primary); font-weight: 700; text-decoration: underline; text-underline-offset: 2px; }
.cb__sub { display: flex; align-items: center; gap: 0.5ch; min-width: 0; color: var(--fg-dim); font-size: var(--fs-micro); }
.cb__chip { flex: none; padding: 0 0.6ch; border-radius: var(--radius-sm); background: var(--panel-hi); color: var(--fg-mute); white-space: nowrap; }
.cb__keep { flex: none; white-space: nowrap; }
.cb__rest { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cb__keep + .cb__rest::before { content: '· '; }
.cb__mono { font-family: var(--font-mono); }
.cb__check { flex: none; color: var(--primary); visibility: hidden; }
.cb__opt.is-selected .cb__check { visibility: visible; }
.cb__none { padding: 0.5rem 0.75ch; color: var(--fg-dim); font-size: var(--fs-body-sm); }
</style>
