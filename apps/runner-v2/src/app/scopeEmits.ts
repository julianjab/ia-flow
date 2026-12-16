/**
 * Lo que un `emit` de la fuente de un ámbito no puede publicar (T226). La fuente la edita la
 * organización, y un evento derivado llega a toda pipeline que lo escuche: también a las globales
 * del runner, que no filtran por `scope`. Si el `emit` eligiera su `scope` o la task de su payload
 * (`owner`, `repo`, …), forjaría un evento de otro proyecto o del repo de otra cuenta, y la
 * pipeline global trabajaría ese repo con su credencial. Así, un evento de un ámbito sólo trae la
 * task que su webhook verificado trajo: la hereda del evento que lo originó (`deriveEvent`).
 *
 * Vetado, a cualquier profundidad de un documento: `scope` en un `emit`, un `payload` que no es un
 * objeto (una plantilla entera puede traer cualquier clave) y, en el payload, las claves que un
 * evento derivado hereda (`INHERITED_PAYLOAD_KEYS`). Las plantillas en otras claves siguen. Y el
 * TIPO de lo que sólo publica el ingreso (`github.*`, `slack.*`): los intakes globales lo toman como
 * un webhook verificado y sacan del payload la instalación y el repo. Un tipo en plantilla tampoco:
 * al correr puede ser cualquiera. Puro.
 */
import { INHERITED_PAYLOAD_KEYS } from '@ia-flow/agent-engine'
import type { DefinitionSource, SourceDocs } from '@ia-flow/agent-engine-definitions'
import { type BlockKind, type BlockProblem, SOURCE_BLOCK_ID } from '@ia-flow/shared'
import { RAW_PREFIX, SLACK_PREFIX } from '../intake/listening.js'

const INHERITED: ReadonlySet<string> = new Set(INHERITED_PAYLOAD_KEYS)
/** Los tipos que publica sólo el ingreso: un webhook de GitHub, un mensaje de Slack. */
const INGRESS_PREFIXES = [RAW_PREFIX, SLACK_PREFIX]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Los problemas de un nodo `emit` en `path`. */
function emitProblems(node: Record<string, unknown>, path: string): Array<[string, string]> {
  const found: Array<[string, string]> = []
  const type = String(node.emit)
  if (type.includes('{{')) {
    found.push([`${path}.emit`, 'el tipo de un emit de un ámbito va escrito, sin plantilla'])
  } else if (INGRESS_PREFIXES.some((prefix) => type.startsWith(prefix))) {
    found.push([`${path}.emit`, `"${type}" lo publica sólo el ingreso del runner`])
  }
  if ('scope' in node) {
    found.push([`${path}.scope`, 'un emit de un ámbito no elige su scope: hereda el del evento'])
  }
  const { payload } = node
  if (payload === undefined) return found
  if (!isRecord(payload)) {
    found.push([
      `${path}.payload`,
      'el payload de un emit de un ámbito es un objeto, no una plantilla entera',
    ])
    return found
  }
  for (const key of Object.keys(payload)) {
    if (INHERITED.has(key)) {
      found.push([`${path}.payload.${key}`, `"${key}" es de la task: el evento lo hereda`])
    }
  }
  return found
}

/** Todos los `emit` de `value`, con su ruta (`do[2]`, `exits.done.default[0]`). */
function walk(value: unknown, path: string, out: Array<[string, string]>): void {
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) walk(item, `${path}[${i}]`, out)
    return
  }
  if (!isRecord(value)) return
  if (typeof value.emit === 'string') out.push(...emitProblems(value, path))
  for (const [key, child] of Object.entries(value)) walk(child, path ? `${path}.${key}` : key, out)
}

const LISTS = [
  ['agents', 'agents'],
  ['pipelines', 'flows'],
  ['events', 'events'],
] as const satisfies ReadonlyArray<readonly [keyof SourceDocs, BlockKind]>

/** Los `emit` de la fuente que forjan su scope o su task, como problemas de cada bloque. */
export function forgedEmits(docs: SourceDocs): BlockProblem[] {
  const located: Array<{ kind: BlockKind; id: string; doc: unknown }> = [
    { kind: 'source', id: SOURCE_BLOCK_ID, doc: docs.source?.doc },
    ...LISTS.flatMap(([list, kind]) =>
      ((docs[list] ?? []) as Array<{ doc: { id?: string } }>).map(({ doc }) => ({
        kind,
        id: doc.id ?? '',
        doc,
      })),
    ),
  ]
  return located.flatMap(({ kind, id, doc }) => {
    const found: Array<[string, string]> = []
    walk(doc, '', found)
    return found.map(([path, message]) => ({
      ref: { kind, id },
      path,
      message,
      severity: 'error' as const,
    }))
  })
}

/**
 * La fuente de un ámbito que no carga con un `emit` forjado: lo mismo que un documento inválido
 * (la recarga sigue con la última versión buena; la primera, tira). Cubre lo que no pasó por la
 * API de bloques: una fuente vieja o escrita a mano en la base.
 */
export function withoutForgedEmits(datasource: DefinitionSource): DefinitionSource {
  return {
    version: () => datasource.version(),
    read: () => {
      const docs = datasource.read()
      const [first, ...rest] = forgedEmits(docs)
      if (first) {
        const more = rest.length > 0 ? ` (y ${rest.length} más)` : ''
        throw new Error(`${first.ref.kind}/${first.ref.id}: ${first.path}: ${first.message}${more}`)
      }
      return docs
    },
  }
}
