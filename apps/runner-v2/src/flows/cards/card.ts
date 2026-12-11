/**
 * La tarjeta de agente: un agente en una columna del board, con cuándo corre, su brief, sus
 * salidas, qué puede usar y dónde corre. Es lo que la web edita en vez del YAML; lo que no entra
 * en este molde queda "editado a mano" (`ManualPiece`) y se conserva tal cual.
 *
 * El orden de las tarjetas de una columna es la prioridad: si varias aplican al mismo evento corre
 * la primera (una pipeline `firstMatch` por columna × evento).
 *
 * `readCards` la lee de una config y `compileCards` la vuelve a escribir: lo que la tarjeta no
 * muestra (los filtros del eco, los valores de "Avanzado") viaja en ella para que la vuelta
 * signifique lo mismo. Pasa a `@ia-flow/shared` cuando la web lo use.
 */
import type { AgentDoc, PipelineDoc } from '@ia-flow/agent-engine-definitions'

export type ConditionRow = NonNullable<PipelineDoc['when']>[number]
export type WhenText = NonNullable<PipelineDoc['whenText']>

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

/** Dónde vive la tarjeta: una columna, o la franja de lo que corre en cualquiera (el CI rojo, un
 *  review sobre el PR). */
export type CardPlace = { column: string } | { anywhere: true }

/** El campo con el que el YAML nombra la columna: el estado de la card, o el destino de un cambio
 *  de estado (`to`, sólo en `issue.status_changed`). */
export type ColumnField = 'item.status' | 'to'

/** Una vía por la que corre la tarjeta: una pipeline del engine y el paso que es suyo. */
export interface CardRun {
  /** La pipeline de la config; sin esto, una vía nueva (el generador le pone id). */
  pipeline?: string
  /** Su lugar entre los pasos de la pipeline: la prioridad dentro de la columna. */
  order: number
  triggers: CardTrigger[]
  /** Los eventos del engine (`on`); sin esto, los de `triggers`. */
  on?: string[]
  /** El `when` de la pipeline y el del paso en forma canónica (`canonicalRows`), sin la columna
   *  ni los filtros del eco. Se combinan con `y`. */
  conditions: { pipeline: ConditionRow[]; step: ConditionRow[] }
  /** Las condiciones usaban `o`: en la tarjeta son grupos (`any`/`all`). */
  grouped: boolean
  /** Un modelo decide si corre (`whenText` de la pipeline o del paso). */
  judge: { pipeline?: WhenText; step?: WhenText }
  brief?: string
  /** Lo que la tarjeta no muestra y el generador escribe solo. */
  filters: {
    column: ColumnField
    /** Los filtros del eco (el comentario de un bot, la card que edita GitHub) leídos del YAML;
     *  sin esto, los del generador para sus `triggers`. */
    echo?: { pipeline: ConditionRow[]; step: ConditionRow[] }
  }
  /** Claves de la pipeline que la tarjeta no edita (`exclusive`, `ifRunning`, `maxRuns`…), con su
   *  valor: se conservan en "Avanzado". */
  advanced: Record<string, unknown>
}

export interface AgentCard {
  agent: string
  place: CardPlace
  runs: CardRun[]
}

/** Qué pasa al elegir una salida, si entra en lo básico. */
export type ExitEffect =
  | { kind: 'move'; column: string }
  | { kind: 'labels'; add: string[]; remove: string[] }
  | { kind: 'field'; field: string; value: string }
  | { kind: 'close' }
  | { kind: 'agent'; agent: string }
  | { kind: 'slack'; with?: Record<string, unknown> }
  /** Publica la rama, abre o completa el PR y espera el CI; en verde (o al vencer) pasa a `then`. */
  | { kind: 'deliver_pr'; then: string; timeout: string }
  | { kind: 'nothing' }

type ExitRoute = NonNullable<AgentDoc['routes']>[string]

export interface CardExit {
  name: string
  when?: string
  effects: ExitEffect[]
  /** Por qué no entra en lo básico (una pausa, un efecto condicional): `route` se conserva tal
   *  cual y los `effects` sólo la describen. */
  manual?: string
  route?: ExitRoute
}

type ActionEntry = NonNullable<AgentDoc['actions']>[number]

export interface CardUse {
  action: string
  write: boolean
  configured: boolean
  /** La entrada del YAML (con su `with`/`options`). */
  entry: ActionEntry
}

/** Lo que la tarjeta muestra del agente, igual en todas sus columnas. */
export interface CardAgent {
  id: string
  prompt: string
  /** `conditional`: elige host o modelo según la task (`providers` con `when`). */
  runsWhere: 'default' | 'simple' | 'conditional'
  where: Pick<AgentDoc, 'provider' | 'providers' | 'providerConfig'>
  allowWrites?: boolean
  uses: CardUse[]
  exits: CardExit[]
  /** Claves del agente fuera de las cinco secciones, con su valor: se conservan en "Avanzado". */
  advanced: Record<string, unknown>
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

export const placeKey = (place: CardPlace): string =>
  'column' in place ? `column:${place.column}` : 'anywhere'
