<script setup lang="ts">
import { computed } from 'vue';
import HintIcon from '@/ui/HintIcon.vue';
import ToggleSwitch from '@/ui/ToggleSwitch.vue';

// Si ya corre: qué hace la regla cuando la tarea ya tiene una corrida (`ifRunning`), una en cola
// (`ifQueued`) o una en espera (`ifPaused`), y si tapa a las demás de su aviso (`exclusive`). Lo
// que se elige acá pisa sólo ese control de la política; lo propio lleva raya `--info`.

type Topes = Record<string, unknown>;

const props = defineProps<{ value: Topes; disabled?: boolean }>();
const emit = defineEmits<{ update: [key: string, value: unknown] }>();

const GROUPS = [
  { key: 'ifRunning', label: 'Misma tarea', options: [['wait', 'Espera'], ['skip', 'Salta'], ['interrupt', 'Corta']] },
  { key: 'ifQueued', label: 'En cola', options: [['replace', 'Reemplaza'], ['keep', 'Mantiene']] },
  { key: 'ifPaused', label: 'En espera', options: [['supersede', 'Reemplaza'], ['wait', 'Espera']] },
] as const;

const exclusive = computed(() => props.value.exclusive === true);

/** Tocar la opción elegida la deja como dice la política (quita el valor propio). */
function choose(key: string, option: string) {
  emit('update', key, props.value[key] === option ? undefined : option);
}
</script>

<template>
  <div class="running">
    <div v-for="g in GROUPS" :key="g.key" class="ff-row" :class="{ 'running--own': value[g.key] !== undefined }">
      <span :id="`running-${g.key}`" class="uc-label">{{ g.label }}</span>
      <div class="seg" role="radiogroup" :aria-labelledby="`running-${g.key}`">
        <button
          v-for="[option, label] in g.options"
          :key="option"
          type="button"
          class="seg__btn"
          role="radio"
          :aria-checked="value[g.key] === option"
          :aria-pressed="value[g.key] === option"
          :disabled="disabled"
          @click="choose(g.key, option)"
        >
          {{ label }}
        </button>
      </div>
      <span v-if="value[g.key] === undefined" class="ff-hint">Como dice la política (o el motor).</span>
    </div>
    <div class="running__excl" :class="{ 'running--own': value.exclusive !== undefined }">
      <ToggleSwitch :checked="exclusive" label="Exclusiva" :disabled="disabled" @change="(v) => emit('update', 'exclusive', v ? true : undefined)" />
      <HintIcon control="Exclusiva" text="Si corre, las demás reglas de este aviso no corren." />
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.running {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}
.running .seg {
  max-width: 22rem;
}
.running .seg__btn {
  min-height: var(--tap-h);
}
.running--own {
  padding-left: 0.6rem;
  border-left: 3px solid var(--info);
}
.running__excl {
  display: flex;
  align-items: center;
}
</style>
