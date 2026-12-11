<script setup lang="ts">
import type { EventTypeInfo } from '@ia-flow/shared';
import { computed } from 'vue';
import { eventOptions } from '@/features/canvas/labels';
import Combobox from '@/ui/Combobox.vue';

// El tipo de evento que dispara la pipeline: se filtra al escribir y cada fila dice qué es y de
// dónde sale (llegó, declarado, conocido) con cuántas muestras tiene; agrupados por eso. Un tipo
// que todavía no está en la lista también vale.

const props = defineProps<{ types: EventTypeInfo[]; modelValue: string }>();
const emit = defineEmits<{ 'update:modelValue': [type: string] }>();

const options = computed(() => eventOptions(props.types));
</script>

<template>
  <div class="ep" data-test="event-picker">
    <label class="uc-label" for="ep-box">Evento</label>
    <Combobox
      id="ep-box"
      :options="options"
      :model-value="modelValue"
      label="Evento"
      placeholder="Buscar: comentario, issue_comment, label…"
      empty="— elegí el evento —"
      mono
      free
      @update:model-value="emit('update:modelValue', $event)"
    />
  </div>
</template>

<style scoped>
.ep { display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; }
</style>
