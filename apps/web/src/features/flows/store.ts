import type { Flow, FlowCatalog, FlowInput } from '@ia-flow/shared'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { extractErrorMessage } from '@/composables/extractErrorMessage'
import {
  deleteFlow,
  flowsBase,
  getFlows,
  importFlow,
  saveFlow,
  setFlowsBase,
} from '@/features/flows/api'

// Los flujos y su catálogo: los comparten la lista y el editor, y sobreviven a ir de uno al otro.

export const useFlowsStore = defineStore('flows', () => {
  const flows = ref<Flow[]>([])
  const catalog = ref<FlowCatalog | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  /** Mirar los flujos de otro lugar (otra instalación): lo leído de antes no es de ahí. */
  function useBase(path: string) {
    if (flowsBase() === path) return
    setFlowsBase(path)
    flows.value = []
    catalog.value = null
    error.value = null
  }

  async function load() {
    loading.value = true
    try {
      const response = await getFlows()
      flows.value = response.flows
      catalog.value = response.catalog
      error.value = null
    } catch (err) {
      error.value = extractErrorMessage(err)
    } finally {
      loading.value = false
    }
  }

  /** Guarda y deja la lista al día. Tira con el mensaje del runner si no se pudo. */
  async function save(id: string | null, input: FlowInput): Promise<Flow> {
    return keep(await saveFlow(id, input))
  }

  /** Importa un proyecto de la config. Tira con el mensaje del runner si no se pudo. */
  async function importFrom(project: string): Promise<Flow> {
    return keep(await importFlow(project))
  }

  /** Deja en la lista un flujo que el runner devolvió (guardado, importado, propuesto como PR). */
  function keep(saved: Flow): Flow {
    const at = flows.value.findIndex((flow) => flow.id === saved.id)
    if (at >= 0) flows.value.splice(at, 1, saved)
    else flows.value.push(saved)
    return saved
  }

  async function remove(id: string) {
    await deleteFlow(id)
    flows.value = flows.value.filter((flow) => flow.id !== id)
  }

  return { flows, catalog, loading, error, useBase, load, save, importFrom, keep, remove }
})
