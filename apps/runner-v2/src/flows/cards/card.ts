/**
 * La tarjeta de agente: un agente en una columna del board, con cuándo corre, su brief, sus
 * salidas, qué puede usar y dónde corre. Es lo que la web edita en vez del YAML; lo que no entra
 * en este molde queda "editado a mano" (`ManualPiece`) y se conserva tal cual.
 *
 * El orden de las tarjetas de una columna es la prioridad: si varias aplican al mismo evento corre
 * la primera (una pipeline `firstMatch` por columna × evento).
 *
 * Por ahora es el modelo de lectura (`readCards`); pasa a `@ia-flow/shared` cuando la web lo use.
 */
import type { PipelineDoc } from '@ia-flow/agent-engine-definitions'

export type ConditionRow = NonNullable<PipelineDoc['when']>[number]

/** Lo que dispara una tarjeta: el evento del engine, agrupado como lo ve una persona. */
export type CardTrigger =
  | 'arrive'
  | 'created'
  | 'card_edited'
  | 'comment'
  | 'ci'
  | 'pr_review'
  | 'pull_request'
  | 'labeled'
  | 'unlabeled'
  | 'unblocked'
  | 'blockers_refined'
  | 'related_merged'
  | 'pr_conflict'
  | 'base_merged'
  | 'child_status_changed'
  | 'child_labeled'
  | 'child_closed'

/** Una vía por la que corre la tarjeta: una pipeline del engine y el paso que es suyo. */
export interface CardRun {
  pipeline: string
  /** Su lugar entre los pasos de la pipeline: la prioridad dentro de la columna. */
  order: number
  triggers: CardTrigger[]
  /** El `when` de la pipeline y el del paso, sin los filtros que el generador pone solo (la
   *  columna, el eco del bot, el comentario de una persona). Se combinan con `y`. */
  conditions: { pipeline: ConditionRow[]; step: ConditionRow[] }
  /** Las condiciones usan `o`: escribirlas en una sola lista necesita grupos (`any`/`all`). */
  grouped: boolean
  /** Un modelo decide si corre (`whenText` de la pipeline o del paso). */
  judge: boolean
  brief?: string
  /** Claves de la pipeline que no son el default del generador: se conservan en "Avanzado". */
  advanced: string[]
}

export interface AgentCard {
  agent: string
  /** `null`: corre en cualquier columna (el CI rojo, un review). */
  column: string | null
  runs: CardRun[]
}

/** Qué pasa al elegir una salida, si entra en lo básico. */
export type ExitEffect =
  | { kind: 'move'; column: string }
  | { kind: 'labels'; add: string[]; remove: string[] }
  | { kind: 'agent'; agent: string }
  | { kind: 'slack' }
  | { kind: 'nothing' }

export interface CardExit {
  name: string
  when?: string
  effects: ExitEffect[]
  /** Por qué no entra en lo básico (una pausa, un efecto condicional): se conserva tal cual. */
  manual?: string
}

/** Lo que la tarjeta muestra del agente, igual en todas sus columnas. */
export interface CardAgent {
  id: string
  /** `conditional`: elige host o modelo según la task (`providers` con `when`). */
  runsWhere: 'default' | 'simple' | 'conditional'
  uses: { action: string; write: boolean; configured: boolean }[]
  exits: CardExit[]
  /** Claves del agente fuera de las cinco secciones: se conservan en "Avanzado". */
  advanced: string[]
}

/** Una pieza de la config que no entra como tarjeta: se ve, no se edita. */
export interface ManualPiece {
  kind: 'pipeline' | 'agent'
  id: string
  reasons: string[]
}

export interface ReadCards {
  cards: AgentCard[]
  agents: CardAgent[]
  manual: ManualPiece[]
}
