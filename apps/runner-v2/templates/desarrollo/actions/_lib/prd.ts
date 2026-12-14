/**
 * El PRD del flujo de desarrollo como datos: tres bloques cortos que se leen de un vistazo y que
 * después sirven de checklist. El refiner lo escribe con `update_prd` (el schema valida la forma
 * antes de tocar el issue); el implementer tilda `plan` y `criterios_aceptacion` a medida que
 * avanza, y el reviewer verifica esos tildes contra el diff.
 */
import { type IssueSectionDefinition, wrapSection } from '@ia-flow/github-tools'
import { z } from 'zod'

const oneLine = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim()
const checklist = (id: string, items: string[]) =>
  wrapSection(id, items.map((item) => `- [ ] ${oneLine(item)}`).join('\n'))

const Prd = z.strictObject({
  objetivo: z
    .string()
    .min(1)
    .describe('1-2 líneas: qué cambia y para quién. Se entiende sin haber leído el código.'),
  plan: z
    .array(
      z.strictObject({
        path: z
          .string()
          .regex(/^[\w@./[\]-]+(:\d+(-\d+)?)?$/, 'ruta/al/archivo.ts o ruta/al/archivo.ts:línea')
          .describe('El archivo, verificado en el repo (o que se crea); los tests también van acá'),
        cambio: z.string().min(1).describe('Qué cambia ahí, en una línea'),
      }),
    )
    .min(1)
    .describe(
      'Un ítem por unidad de trabajo, en el orden en que se construye. El implementer los tilda.',
    ),
  criterios_aceptacion: z
    .array(
      z.strictObject({
        criterio: z.string().min(1).describe('Un comportamiento observable, en una línea'),
        verificacion: z
          .string()
          .min(1)
          .describe(
            'El comando exacto que lo prueba (el test del archivo, el typecheck, el lint…)',
          ),
      }),
    )
    .min(1)
    .describe('Lo que tiene que ser cierto al terminar, cada uno con cómo se comprueba'),
})
type Prd = z.infer<typeof Prd>

function renderPrd(prd: Prd): string {
  return [
    '## 🎯 Objetivo',
    oneLine(prd.objetivo),
    '',
    '## 🛠️ Plan',
    checklist(
      'prd.plan',
      prd.plan.map((item) => `\`${item.path}\` — ${item.cambio}`),
    ),
    '',
    '## ✅ Criterios de aceptación',
    checklist(
      'prd.criterios_aceptacion',
      prd.criterios_aceptacion.map((c) => `${c.criterio} → \`${oneLine(c.verificacion)}\``),
    ),
  ].join('\n')
}

export interface IssueBodySection {
  definition: IssueSectionDefinition
  /** Los checklists tildables del bloque: `<campo>` → cómo se nombra en la tool. */
  checklists: Record<string, string>
}

/** Los bloques del body que existen. Un permiso sobre otro id falla al montar. */
export const ISSUE_BODY_SECTIONS: Record<string, IssueBodySection> = {
  prd: {
    definition: {
      id: 'prd',
      title: 'PRD',
      schema: Prd,
      render: (data) => renderPrd(data as Prd),
    },
    checklists: {
      plan: 'el Plan del PRD',
      criterios_aceptacion: 'los Criterios de aceptación del PRD',
    },
  },
}
