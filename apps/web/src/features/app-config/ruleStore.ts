import {
  type ActionInfo,
  type BlockProblem,
  BlockRejectionSchema,
  type BlockSummary,
  type EventSample,
  type EventTypeInfo,
} from '@ia-flow/shared'
import { isAxiosError } from 'axios'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import * as api from './api'
import { NOT_ECHO, rowOf } from './model/conditions'
import { failureOf, useAppConfigStore } from './store'

// Las reglas (flujos) de un ámbito y la que está abierta: su documento como borrador, el `rev` de
// la fuente al leerla y lo que dijo el runner al guardar. Guardar es `PUT …/flows/:id` con
// `if_rev`: un 409 es que alguien guardó antes; un 422, los problemas, cada uno en su campo.

export type FlowDoc = Record<string, unknown> & {
  id: string
  on: string[]
  do: Record<string, unknown>[]
}

/** El id de una regla nueva a partir de su nombre: minúsculas, dígitos y guiones. */
export function slugOf(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Una regla nueva: sin aviso, con «No es eco» en Sólo si y Haz vacío. */
export const newFlow = (): FlowDoc => ({
  id: '',
  name: '',
  on: [],
  when: [rowOf(NOT_ECHO)],
  do: [],
})

/** Una regla nueva sin nombre: no tiene id con el que guardarse. */
const NO_NAME: BlockProblem = {
  ref: { kind: 'flows', id: 'nueva' },
  path: 'name',
  message: 'Ponle un nombre.',
  severity: 'error',
}

const statusOf = (err: unknown) => (isAxiosError(err) ? err.response?.status : undefined)

export const useRuleStore = defineStore('app-config-rules', () => {
  const app = useAppConfigStore()
  const scope = ref<api.ScopeRef | null>(null)
  const summary = ref<BlockSummary | null>(null)
  const events = ref<EventTypeInfo[] | null>(null)
  const actions = ref<ActionInfo[] | null>(null)
  const error = ref<string | null>(null)

  /** La regla abierta: `isNew` hasta que se guarda por primera vez. */
  const draft = ref<FlowDoc | null>(null)
  const isNew = ref(false)
  const rev = ref<number | null>(null)
  const saved = ref<string | null>(null)
  const problems = ref<BlockProblem[]>([])
  const conflict = ref(false)
  const saving = ref(false)
  const exits = ref<Record<string, string[]>>({})
  const samples = ref<Record<string, EventSample[]>>({})

  const flows = computed(() => summary.value?.blocks.filter((b) => b.kind === 'flows') ?? [])
  const agents = computed(
    () => summary.value?.blocks.filter((b) => b.kind === 'agents').map((b) => b.id) ?? [],
  )
  const conditions = computed(
    () => summary.value?.blocks.filter((b) => b.kind === 'conditions').map((b) => b.id) ?? [],
  )
  const dirty = computed(() => draft.value !== null && JSON.stringify(draft.value) !== saved.value)

  /** Una llamada con el token de la persona; un 401 cierra su sesión. */
  async function call<T>(run: (token: string, s: api.ScopeRef) => Promise<T>): Promise<T | null> {
    const token = app.token
    const current = scope.value
    if (!token || !current) return null
    try {
      return await run(token, current)
    } catch (err) {
      if (statusOf(err) === 401) app.logout()
      else error.value = failureOf(err)
      return null
    }
  }

  /** Abre un ámbito: el índice de sus bloques, sus avisos y sus acciones, a la vez. */
  async function load(next: api.ScopeRef): Promise<void> {
    const same = scope.value && JSON.stringify(scope.value) === JSON.stringify(next)
    if (!same) {
      summary.value = null
      events.value = null
      actions.value = null
      exits.value = {}
      samples.value = {}
    }
    scope.value = next
    error.value = null
    const [index, types, catalog] = await Promise.all([
      call((t, s) => api.getBlocks(t, s)),
      call((t, s) => api.getEventTypes(t, s)),
      call((t, s) => api.getActions(t, s)),
    ])
    if (index) summary.value = index
    if (types) events.value = types.types
    if (catalog) actions.value = catalog.actions
  }

  function begin(doc: FlowDoc, fresh: boolean, atRev: number | null) {
    draft.value = doc
    saved.value = JSON.stringify(doc)
    isNew.value = fresh
    rev.value = atRev
    problems.value = []
    conflict.value = false
  }

  /** Abre una regla guardada, o una nueva (`nueva`). */
  async function open(id: string): Promise<void> {
    if (id === 'nueva') {
      begin(newFlow(), true, summary.value?.rev ?? null)
      return
    }
    draft.value = null
    const read = await call((t, s) => api.getBlock(t, s, 'flows', id))
    if (read) begin(read.doc as FlowDoc, false, read.rev)
  }

  /** Las salidas de un agente, para «Salidas → pasos» (se piden una vez por agente). */
  async function loadExits(agentId: string): Promise<void> {
    if (!agentId || exits.value[agentId]) return
    const read = await call((t, s) => api.getBlock(t, s, 'agents', agentId))
    if (!read) return
    const declared = Object.keys((read.doc.exits as Record<string, unknown> | undefined) ?? {})
    exits.value = { ...exits.value, [agentId]: declared.length > 0 ? declared : ['done'] }
  }

  /** Las últimas muestras de un aviso, para «Datos del aviso». */
  async function loadSamples(type: string): Promise<void> {
    if (!type || samples.value[type]) return
    const list = await call((t, s) => api.getSamples(t, s, type))
    if (list) samples.value = { ...samples.value, [type]: list.samples }
  }

  /** Lo que respondió el runner a un guardado que no pasó: sesión, conflicto o problemas. */
  function rejected(err: unknown): void {
    const status = statusOf(err)
    if (status === 401) {
      app.logout()
      return
    }
    if (status === 409) {
      conflict.value = true
      return
    }
    const rejection =
      status === 422
        ? BlockRejectionSchema.safeParse(isAxiosError(err) ? err.response?.data : null)
        : null
    problems.value = rejection?.success ? rejection.data.problems : []
    error.value = rejection?.success ? rejection.data.error : failureOf(err)
  }

  /** Guarda la regla abierta. `true` si quedó guardada. */
  async function save(): Promise<boolean> {
    const doc = draft.value
    const token = app.token
    const current = scope.value
    if (!doc || !token || !current) return false
    const id = isNew.value ? slugOf(String(doc.name ?? '')) : doc.id
    if (!id) {
      problems.value = [NO_NAME]
      return false
    }
    const body = { doc: { ...doc, id }, if_rev: rev.value ?? summary.value?.rev ?? 0 }
    saving.value = true
    problems.value = []
    conflict.value = false
    error.value = null
    try {
      const result = await api.putBlock(token, current, 'flows', id, body)
      begin(body.doc, false, result.rev)
      problems.value = result.problems
      await load(current)
      return true
    } catch (err) {
      rejected(err)
      return false
    } finally {
      saving.value = false
    }
  }

  return {
    scope,
    summary,
    flows,
    agents,
    conditions,
    events,
    actions,
    error,
    draft,
    isNew,
    rev,
    dirty,
    problems,
    conflict,
    saving,
    exits,
    samples,
    load,
    open,
    loadExits,
    loadSamples,
    save,
  }
})
