<script setup lang="ts">
import { computed, ref } from 'vue';

// Activa o apagada. Prender una pipeline sin condiciones pide confirmar: correría con cada evento
// de su tipo (menos el eco, si usa «No es eco»). Ya activa así, el aviso queda a la vista. Con
// `saves`, cambiarlo se guarda en el acto (lo hace quien la usa) y la línea lo dice.

const props = withDefaults(
  defineProps<{ modelValue: boolean; type: string; conditions: number; echo: boolean; busy?: boolean; saves?: boolean }>(),
  { busy: false, saves: false },
);
const emit = defineEmits<{ 'update:modelValue': [on: boolean]; 'add-condition': [] }>();

const asking = ref(false);
const hint = computed(() => {
  if (props.busy) return props.modelValue ? 'apagando…' : 'activando…';
  if (!props.saves) return props.modelValue ? 'se activa al crearla' : 'no corre todavía';
  return props.modelValue ? 'corre con lo que pase · guardado' : 'no corre · guardado';
});
// Sin evento todavía no hay a qué avisarle: lo que falta lo dice el pie.
const bare = computed(() => props.type !== '' && props.conditions === 0);
const every = computed(() => `cualquier ${props.type}${props.echo ? ' que no sea eco' : ''}`);

function toggle(event: Event) {
  const input = event.target as HTMLInputElement;
  const on = input.checked;
  // Controlado: el switch muestra `modelValue`; cambia cuando quien lo usa lo confirma (o lo
  // guarda), y si guardar falla vuelve solo a como estaba.
  input.checked = props.modelValue;
  if (on && bare.value) {
    asking.value = true;
    return;
  }
  asking.value = false;
  emit('update:modelValue', on);
}
function confirm() {
  asking.value = false;
  emit('update:modelValue', true);
}
function addCondition() {
  asking.value = false;
  emit('add-condition');
}
</script>

<template>
  <div class="as">
    <label class="as__row">
      <input class="as__switch" type="checkbox" role="switch" :checked="modelValue" :disabled="busy" data-test="canvas-enabled" @change="toggle" />
      <span class="as__label">{{ modelValue ? 'Activa' : 'Apagada' }}</span>
      <span class="as__hint" data-test="enabled-hint">{{ hint }}</span>
    </label>
    <div v-if="asking || (modelValue && bare)" class="iaf-notice iaf-notice--warn" role="alert" data-test="no-conditions">
      <div class="iaf-notice__text">
        <p class="iaf-notice__title">Sin condiciones: corre con {{ every }}</p>
        <p class="iaf-notice__body">Cada uno corre sus pasos. Agregale una condición para que corra sólo cuando corresponde.</p>
      </div>
      <button type="button" class="btn btn--ghost" data-test="add-first-condition" @click="addCondition">+ Condición</button>
      <button v-if="asking" type="button" class="btn" data-test="enable-anyway" @click="confirm">Activar igual</button>
    </div>
  </div>
</template>

<style scoped>
.as { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
.as__row { display: flex; align-items: center; gap: 0.6rem; min-height: var(--tap-h); min-width: 0; cursor: pointer; }
.as__switch {
  flex: none; position: relative; width: 2.5rem; height: 1.4rem; margin: 0; border-radius: 999px; background: var(--panel-hi);
  border: 1px solid var(--border-hi); appearance: none; cursor: pointer; transition: background 0.12s;
}
.as__switch::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: calc(1.4rem - 6px); height: calc(1.4rem - 6px); border-radius: 50%;
  background: var(--fg-dim); transition: transform 0.12s, background 0.12s;
}
.as__switch:checked { background: var(--primary); border-color: var(--primary); }
.as__switch:checked::after { transform: translateX(1.1rem); background: var(--on-primary); }
.as__switch:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.as__label { flex: none; font-weight: 600; }
.as__hint { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--fg-dim); font-size: var(--fs-body-sm); }
</style>
