import {
  type ActionInfo,
  type BlockChange,
  type BlockKind,
  type BlockProblem,
  BlockRejectionSchema,
  type BlockSummary,
  type DryRunResult,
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
  /** Los agentes leídos, enteros (3 · Paso edita sus salidas). */
  const agentDocs = ref<Record<string, Record<string, unknown>>>({})
  const samples = ref<Record<string, EventSample[]>>({})
  /** La regla como está guardada ahora, leída al chocar con otro guardado («Ver los dos»). */
  const theirs = ref<FlowDoc | null>(null)
  /** Las ejecuciones pausadas en flujos de esta fuente, según la última validación. */
  const waitingRuns = ref(0)

  const flows = computed(() => summary.value?.blocks.filter((b) => b.kind === 'flows') ?? [])
  const agents = computed(
    () => summary.value?.blocks.filter((b) => b.kind === 'agents').map((b) => b.id) ?? [],
  )
  const conditions = computed(
    () => summary.value?.blocks.filter((b) => b.kind === 'conditions').map((b) => b.id) ?? [],
  )
  const dirty = computed(() => draft.value !== null && JSON.stringify(draft.value) !== saved.value)
  /** La regla como se abrió; `null` si es nueva. */
  const original = computed<FlowDoc | null>(() =>
    isNew.value || !saved.value ? null : (JSON.parse(saved.value) as FlowDoc),
  )
  const policies = computed(
    () => summary.value?.blocks.filter((b) => b.kind === 'policies').map((b) => b.id) ?? [],
  )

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
      agentDocs.value = {}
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
    theirs.value = null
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

  /** Un agente leído: su documento y sus salidas (sin `exits`, la de siempre: `done`). */
  function keepAgent(agentId: string, doc: Record<string, unknown>) {
    const declared = Object.keys((doc.exits as Record<string, unknown> | undefined) ?? {})
    agentDocs.value = { ...agentDocs.value, [agentId]: doc }
    exits.value = { ...exits.value, [agentId]: declared.length > 0 ? declared : ['done'] }
  }

  /** Las salidas de un agente, para «Salidas → pasos» (se piden una vez por agente). */
  async function loadExits(agentId: string): Promise<void> {
    if (!agentId || exits.value[agentId]) return
    const read = await call((t, s) => api.getBlock(t, s, 'agents', agentId))
    if (read) keepAgent(agentId, read.doc)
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

  /** El id con el que se guarda la regla: el suyo, o el de su nombre si es nueva. */
  const idOf = (doc: FlowDoc) => (isNew.value ? slugOf(String(doc.name ?? '')) : doc.id)

  /** El documento a guardar: sin `enabled` (corre) o con `enabled: false` (sin activar). */
  function withActivation(doc: FlowDoc, id: string, activate: boolean): FlowDoc {
    const { enabled: _, ...rest } = doc
    return (activate ? { ...rest, id } : { ...rest, id, enabled: false }) as FlowDoc
  }

  /** Guarda bloques en orden, cada uno sobre el `rev` que dejó el anterior. */
  async function putAll(
    token: string,
    at: api.ScopeRef,
    blocks: { kind: BlockKind; id: string; doc: Record<string, unknown> }[],
  ) {
    let current = rev.value ?? summary.value?.rev ?? 0
    let warnings: BlockProblem[] = []
    for (const block of blocks) {
      const result = await api.putBlock(token, at, block.kind, block.id, {
        doc: block.doc,
        if_rev: current,
      })
      current = result.rev
      warnings = [...warnings, ...result.problems]
    }
    return { rev: current, problems: warnings }
  }

  /**
   * Guarda la regla abierta, activa o no, y antes los bloques que cambian con ella (el agente
   * de un paso). `true` si quedó guardada.
   */
  async function save(
    activate = true,
    before: { kind: BlockKind; id: string; doc: Record<string, unknown> }[] = [],
  ): Promise<boolean> {
    const doc = draft.value
    const token = app.token
    const current = scope.value
    if (!doc || !token || !current) return false
    const id = idOf(doc)
    if (!id) {
      problems.value = [NO_NAME]
      return false
    }
    const flow = withActivation(doc, id, activate)
    saving.value = true
    problems.value = []
    conflict.value = false
    error.value = null
    try {
      const result = await putAll(token, current, [...before, { kind: 'flows', id, doc: flow }])
      begin(flow, false, result.rev)
      for (const block of before) if (block.kind === 'agents') keepAgent(block.id, block.doc)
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

  /** Valida el borrador (y los bloques que cambian con él) sin guardar: sus problemas. */
  async function check(before: BlockChange[] = []): Promise<boolean> {
    const doc = draft.value
    if (!doc) return false
    const id = idOf(doc) || 'nueva'
    const changes: BlockChange[] = [
      ...before,
      { op: 'put', kind: 'flows', id, doc: { ...doc, id } },
    ]
    const result = await call((t, s) => api.validate(t, s, changes))
    if (!result) return false
    problems.value = result.problems
    waitingRuns.value = result.waiting_runs
    return result.ok
  }

  /** La versión guardada por otro, para compararla con el borrador. */
  async function loadTheirs(): Promise<void> {
    const doc = draft.value
    if (!doc || isNew.value) return
    const read = await call((t, s) => api.getBlock(t, s, 'flows', doc.id))
    if (read) theirs.value = read.doc as FlowDoc
  }

  /** Qué pasaría con una muestra guardada, con el borrador aplicado. */
  async function tryWith(type: string, index: number): Promise<DryRunResult | null> {
    const doc = draft.value
    if (!doc) return null
    const id = idOf(doc) || 'nueva'
    const draftChanges: BlockChange[] = [{ op: 'put', kind: 'flows', id, doc: { ...doc, id } }]
    return call((t, s) =>
      api.dryRun(t, s, { sample: { type, index }, draft: { changes: draftChanges } }),
    )
  }

  /** Guarda unos topes con nombre (`policies/<id>`). `true` si quedaron guardados. */
  async function savePolicy(id: string, policy: Record<string, unknown>): Promise<boolean> {
    const token = app.token
    const current = scope.value
    if (!token || !current) return false
    try {
      const result = await putAll(token, current, [
        { kind: 'policies', id, doc: { ...policy, id } },
      ])
      rev.value = result.rev
      await load(current)
      return true
    } catch (err) {
      rejected(err)
      return false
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
    agentDocs,
    samples,
    theirs,
    waitingRuns,
    original,
    policies,
    load,
    open,
    loadExits,
    loadSamples,
    save,
    check,
    loadTheirs,
    tryWith,
    savePolicy,
  }
})
