<script setup lang="ts">
// El runner guarda el lienzo en memoria (sin `engine.executions` con `bun-sqlite`): todo lo que se
// guarde acá se pierde cuando lo relancen. Se dice antes de que alguien arme algo.
</script>

<template>
  <div class="iaf-notice iaf-notice--warn" role="status" data-test="memory-notice">
    <div class="iaf-notice__text">
      <p class="iaf-notice__title">Este runner guarda el lienzo en memoria</p>
      <p class="iaf-notice__body">Las pipelines se pierden cuando lo relanzan. Quien lo corre lo arregla con <code>engine.executions: {driver: bun-sqlite}</code> en su runner.yaml.</p>
    </div>
  </div>
</template>
