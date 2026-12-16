/**
 * La validación de los bloques de una fuente, en `BlockProblem` ubicados (`ref` + `path`). Dos de
 * los tres pasos del plan (§3): el schema estricto de un documento (paso 1) y el armado de la
 * fuente entera con el cambio aplicado (paso 2: `SourceBuilder` con los catálogos del runner y
 * `unknownWhenField: 'error'`). El tercero (`if_rev`) es de quien guarda. Puro.
 */
import type { Pipeline } from '@ia-flow/agent-engine'
import { type Catalogs, SourceBuilder, type SourceDocs } from '@ia-flow/agent-engine-definitions'
import {
  type BlockKind,
  BlockKindSchema,
  type BlockProblem,
  SOURCE_BLOCK_ID,
} from '@ia-flow/shared'
import { BLOCK_KINDS, exitsOf, relocated } from './blockDocs.js'

const SOURCE_REF = { kind: 'source', id: SOURCE_BLOCK_ID } as const

/** Una ruta de Zod como la escribe el YAML: `exits.approved.default`, `do[0].agent`. */
export function pathOf(path: readonly PropertyKey[]): string {
  return path.reduce<string>((acc, part) => {
    if (typeof part === 'number') return `${acc}[${part}]`
    return acc ? `${acc}.${String(part)}` : String(part)
  }, '')
}

/** Paso 1: el documento contra su schema estricto. Vacío si pasa. */
export function strictProblems(kind: BlockKind, id: string, doc: unknown): BlockProblem[] {
  const parsed = BLOCK_KINDS[kind].schema.safeParse(doc)
  if (parsed.success) return []
  return parsed.error.issues.map((issue) => ({
    ref: { kind, id },
    path: pathOf(issue.path),
    message: issue.message,
    severity: 'error',
  }))
}

/** `agents/reviewer: ` (al principio o después de otro `: `): el bloque del que habla un error. */
const LOCATION = new RegExp(`(?:^|: )(${BlockKindSchema.options.join('|')})/([^:\\s]+): `, 'g')
/** Un segmento que es una ruta (`do[0]`, `outcomes.reviewer.approved`), no el texto del error. */
const PATH_SEGMENT = /^[\w$-]+(?:\[\d+\])*(?:\.[\w$-]+(?:\[\d+\])*)*$/

/**
 * Un error de armado (`located`: `<bloque>: <ruta>: <qué>`) como problema: el bloque es el más
 * adentro que nombra (un agente que falla al armarse desde un flujo es del agente), y la ruta, los
 * segmentos que lo siguen mientras parezcan rutas. Si no nombra ninguno, es de la fuente.
 */
export function buildProblem(message: string): BlockProblem {
  const matches = [...message.matchAll(LOCATION)]
  const last = matches.at(-1)
  if (!last) return { ref: SOURCE_REF, path: '', message, severity: 'error' }
  const rest = message.slice((last.index ?? 0) + last[0].length).split(': ')
  const path: string[] = []
  while (rest.length > 1 && PATH_SEGMENT.test(rest[0] as string)) path.push(rest.shift() as string)
  return {
    ref: { kind: last[1] as BlockKind, id: last[2] as string },
    path: path.join('.'),
    message: rest.join(': '),
    severity: 'error',
  }
}

/** Lo que valida el runner además del `SourceBuilder` (la config de cada provider). Tira si no. */
export type ExtraValidation = (pipelines: Pipeline[]) => void

/**
 * Un flujo que escucha `agent.<id>.<salida>` de un agente de la fuente que no declara esa salida:
 * el `SourceBuilder` no lo juzga (un tipo que el catálogo no conoce no rompe una carga), pero
 * nunca va a correr. Sí se juzga al editar: es una salida reclamada que no existe.
 */
function claimedExits(docs: SourceDocs): BlockProblem[] {
  const agents = new Map(docs.agents.map(({ doc }) => [doc.id, new Set(exitsOf(doc))]))
  return docs.pipelines.flatMap(({ doc }) =>
    doc.on.flatMap((type, i): BlockProblem[] => {
      const match = /^agent\.(.+)\.([^.]+)$/.exec(type)
      if (!match) return []
      const [, agentId, exit] = match as unknown as [string, string, string]
      const exits = agents.get(agentId)
      if (!exits || exits.has(exit) || exit === 'failed' || exit === 'interrupted') return []
      return [
        {
          ref: { kind: 'flows', id: doc.id },
          path: `on[${i}]`,
          message: `el agente "${agentId}" no declara la salida "${exit}" — declara: ${[...exits].join(', ')}`,
          severity: 'error',
        },
      ]
    }),
  )
}

/**
 * Paso 2: la fuente entera, armada como la armaría el engine pero con `unknownWhenField: 'error'`
 * (un `when` sobre un campo que el evento no trae no pasa, aunque el runner sólo avise). El
 * `SourceBuilder` para en el primer error: hay a lo sumo un problema de armado por vez.
 */
export function sourceProblems(
  docs: SourceDocs,
  catalogs: Catalogs,
  extra?: ExtraValidation,
): BlockProblem[] {
  const problems = claimedExits(docs)
  try {
    const builder = new SourceBuilder({ ...catalogs, unknownWhenField: 'error' })
    const built = builder.build(relocated(docs))
    problems.push(...triggerWarnings(builder, docs, problems))
    extra?.(built.list())
  } catch (error) {
    problems.push(buildProblem((error as Error).message))
  }
  return problems
}

/**
 * Un `on` que nadie publica (`unknownTriggers`): un aviso en el flujo, no un error (lo puede
 * publicar una acción propia). Salvo donde ya hay un error (una salida reclamada que no existe).
 */
function triggerWarnings(
  builder: SourceBuilder,
  docs: SourceDocs,
  errors: readonly BlockProblem[],
): BlockProblem[] {
  const taken = new Set(errors.map(({ ref, path }) => `${ref.kind}/${ref.id}/${path}`))
  return builder.unknownTriggers.flatMap(({ pipeline, on }): BlockProblem[] => {
    const index = docs.pipelines.find(({ doc }) => doc.id === pipeline)?.doc.on.indexOf(on) ?? -1
    const path = `on[${index}]`
    if (taken.has(`flows/${pipeline}/${path}`)) return []
    return [
      {
        ref: { kind: 'flows', id: pipeline },
        path,
        message: `"${on}" no está en el catálogo de eventos ni lo emite un emit de la fuente — ¿un typo? Si lo publica una acción propia, declaralo en events/`,
        severity: 'warning',
      },
    ]
  })
}
