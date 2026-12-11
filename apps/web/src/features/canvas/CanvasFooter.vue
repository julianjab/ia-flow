<script setup lang="ts">
import { ref } from 'vue';
import { RouterLink, type RouteLocationRaw } from 'vue-router';
import MoreMenu from '@/ui/MoreMenu.vue';

// El pie del editor: UNA línea fija abajo (R3) con el estado a la izquierda y Cancelar y Guardar
// a la derecha; Eliminar va en el «…». Confirmar el borrado reemplaza la línea, sin crecer.

const props = defineProps<{ status: string; canSave: boolean; saving: boolean; isNew: boolean; name: string; back: RouteLocationRaw }>();
const emit = defineEmits<{ remove: [] }>();

const confirming = ref(false);
function onMore(id: string) {
  if (id === 'delete') confirming.value = true;
}
</script>

<template>
  <footer class="cf" data-test="canvas-footer">
    <template v-if="confirming">
      <span class="cf__status cf__status--ask">¿Eliminar «{{ props.name }}»?</span>
      <button type="button" class="btn" @click="confirming = false">No</button>
      <button type="button" class="btn btn--destructive" data-test="delete-canvas" @click="emit('remove')">Eliminar</button>
    </template>
    <template v-else>
      <span class="cf__status" :title="status" data-test="canvas-status">{{ status }}</span>
      <RouterLink :to="back" class="btn">Cancelar</RouterLink>
      <button type="submit" class="btn btn--primary" :disabled="!canSave" data-test="save-canvas">
        {{ saving ? 'Guardando…' : isNew ? 'Crear' : 'Guardar' }}
      </button>
      <MoreMenu v-if="!isNew" up label="Más acciones" :items="[{ id: 'delete', label: 'Eliminar la pipeline…', danger: true }]" @pick="onMore" />
    </template>
  </footer>
</template>

<style scoped>
.cf {
  position: sticky; bottom: 0; z-index: 10; display: flex; flex-wrap: nowrap; align-items: center; gap: 0.5rem; min-width: 0;
  margin: 0 -1rem; padding: 0.6rem 1rem calc(0.6rem + env(safe-area-inset-bottom)); border-top: 1px solid var(--border); background: var(--bg);
}
.cf__status { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--fg-dim); font-size: var(--fs-chrome); }
.cf__status--ask { color: var(--fg); font-size: var(--fs-body-sm); }
.cf .btn { flex: none; padding: 0 0.9rem; text-decoration: none; }
</style>
