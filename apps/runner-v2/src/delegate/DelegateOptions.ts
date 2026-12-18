/**
 * Las `options` de `delegate_agent` en el YAML de un agente: en qué agentes de la config puede
 * delegar y con qué topes. La lista la escribe la config, no el modelo: cada entrada es UNA tool
 * con su propio nombre (`as`), así el modelo nunca elige el id de un agente.
 *
 * ```yaml
 * actions:
 *   - action: delegate_agent
 *     options:
 *       agents:
 *         refiner:
 *           as: draft_prd
 *           description: Arma un PRD técnico contra el código de un repo, sin issue
 *           mcp: { github-mcp: github-mcp-readonly, figma-mcp: false }
 *       maxConcurrent: 2
 *       timeoutMinutes: 20
 * ```
 */
import { z } from 'zod'

const ToolName = z
  .string()
  .regex(/^[a-z][a-z0-9_]{2,40}$/, 'un nombre de tool: minúsculas, números y _ (p.ej. draft_prd)')

const DelegateTarget = z.strictObject({
  /** El nombre de la tool que ve el modelo. */
  as: ToolName,
  /** Para qué sirve: lo lee el modelo para decidir cuándo delegar. */
  description: z.string().min(10),
  /**
   * Cada MCP que el agente declara, a su variante de lectura (`github-mcp: github-mcp-readonly`) o
   * `false` para correr sin él. Uno que el agente declara y no está acá no carga: un MCP que
   * escribe (con la identidad del runner) nunca llega a un delegado por descuido.
   */
  mcp: z.record(z.string().min(1), z.union([z.string().min(1), z.literal(false)])).default({}),
  /** Actions propias del agente, de SOLO lectura (`sideEffects: none`), que el delegado conserva
   *  además de las de disco. Una que escribe, o que el agente no tiene, no carga. */
  allowTools: z.array(z.string().min(1)).default([]),
})
export type DelegateTarget = z.infer<typeof DelegateTarget>

export const DelegateOptionsSchema = z.strictObject({
  agents: z
    .record(z.string().min(1), DelegateTarget)
    .refine((agents) => Object.keys(agents).length > 0, 'al menos un agente')
    .refine((agents) => {
      const names = Object.values(agents).map((target) => target.as)
      return new Set(names).size === names.length
    }, 'dos agentes con el mismo `as`'),
  /** Cuántas delegaciones a la vez puede tener abiertas quien llama (su ejecución). */
  maxConcurrent: z.number().int().positive().max(8).default(2),
  /** Cuánto puede tardar una delegación: pasado, se corta (también el proceso del provider). */
  timeoutMinutes: z.number().int().positive().max(120).default(20),
  /** El tope de vueltas del modelo del delegado (`maxToolRounds` de su provider): su costo. */
  maxToolRounds: z.number().int().positive().max(200).default(40),
})
export type DelegateOptions = z.infer<typeof DelegateOptionsSchema>

/** Las options de un `delegate_agent`, o un error que dice qué está mal y dónde. */
export function parseDelegateOptions(raw: unknown, where: string): DelegateOptions {
  const parsed = DelegateOptionsSchema.safeParse(raw ?? {})
  if (!parsed.success) {
    throw new Error(`${where}: delegate_agent: ${z.prettifyError(parsed.error)}`)
  }
  return parsed.data
}
