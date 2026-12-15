import { type BlockKind, type BlockProblem, BlockRejectionSchema } from '@ia-flow/shared'
import { isAxiosError } from 'axios'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import * as api from './api'
import { useRuleStore } from './ruleStore'
import { failureOf, useAppConfigStore } from './store'

// Lo que se edita de a varios bloques del ámbito abierto (el de `useRuleStore`): los flujos de «Si
// algo sale mal» y la biblioteca (condiciones y topes con nombre). Leer es un bloque por id;
// aplicar cambios es en orden, cada uno sobre el `rev` que dejó el anterior, y al final se relee
// el índice.

type Doc = Record<string, unknown>

export interface BlockEdit {
  kind: BlockKind
  id: string
  /** `null` lo borra. */
  doc: Doc | null
}

export const useLibraryStore = defineStore('app-config-library', () => {
  const app = useAppConfigStore()
  const rules = useRuleStore()
  const docs = ref<Record<string, Doc>>({})
  const error = ref<string | null>(null)
  const problems = ref<BlockProblem[]>([])
  const saving = ref(false)

  /** El ámbito de lo leído: otro ámbito empieza de cero. */
  let readFor = ''
  const keyOf = (kind: BlockKind, id: string) => `${kind}/${id}`

  /** Lee los bloques que falten; `false` si alguno no se pudo leer. */
  async function read(kind: BlockKind, ids: readonly string[]): Promise<boolean> {
    const token = app.token
    const scope = rules.scope
    if (!token || !scope) return false
    error.value = null
    if (readFor !== JSON.stringify(scope)) {
      readFor = JSON.stringify(scope)
      docs.value = {}
    }
    try {
      const missing = ids.filter((id) => !docs.value[keyOf(kind, id)])
      const read = await Promise.all(missing.map((id) => api.getBlock(token, scope, kind, id)))
      const next = { ...docs.value }
      for (const block of read) next[keyOf(kind, block.id)] = block.doc
      docs.value = next
      return true
    } catch (err) {
      if (isAxiosError(err) && err.response?.status === 401) app.logout()
      else error.value = failureOf(err)
      return false
    }
  }

  const docOf = (kind: BlockKind, id: string): Doc | undefined => docs.value[keyOf(kind, id)]

  /** Aplica los cambios en orden. `true` si quedaron todos. */
  async function apply(edits: readonly BlockEdit[]): Promise<boolean> {
    const token = app.token
    const scope = rules.scope
    if (!token || !scope || edits.length === 0) return edits.length === 0
    saving.value = true
    error.value = null
    problems.value = []
    let rev = rules.summary?.rev ?? 0
    try {
      for (const edit of edits) {
        const result = edit.doc
          ? await api.putBlock(token, scope, edit.kind, edit.id, { doc: edit.doc, if_rev: rev })
          : await api.deleteBlock(token, scope, edit.kind, edit.id, rev)
        rev = result.rev
        const next = { ...docs.value }
        if (edit.doc) next[keyOf(edit.kind, edit.id)] = edit.doc
        else delete next[keyOf(edit.kind, edit.id)]
        docs.value = next
      }
      return true
    } catch (err) {
      rejected(err)
      return false
    } finally {
      saving.value = false
      await rules.load(scope)
    }
  }

  function rejected(err: unknown) {
    const status = isAxiosError(err) ? err.response?.status : undefined
    if (status === 401) {
      app.logout()
      return
    }
    if (status === 409) {
      error.value = 'Alguien guardó antes que tú. Vuelve a abrir la pantalla para ver lo guardado.'
      return
    }
    const rejection =
      status === 422
        ? BlockRejectionSchema.safeParse(isAxiosError(err) ? err.response?.data : null)
        : null
    problems.value = rejection?.success ? rejection.data.problems : []
    error.value = rejection?.success ? rejection.data.error : failureOf(err)
  }

  return { docs, error, problems, saving, read, docOf, apply }
})
