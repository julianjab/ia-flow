/**
 * Los agentes del catálogo como tarjetas: con qué prompt, salidas y acciones arranca cada uno en
 * un flujo nuevo. Son de ninguna organización: lo propio de cada una se edita en su flujo.
 *
 * Una salida que mueve la card nombra la columna de otro agente (`agent:<id>`): cuál es depende de
 * la fuente del flujo, y la resuelve quien siembra (`seedColumn`).
 */
import type { CardAgent, CardExit, CardUse, FlowCatalogAgent } from '@ia-flow/shared'

/** La columna de otro agente del catálogo, resuelta al sembrar. */
export const agentColumn = (agent: string) => `agent:${agent}`

const use = (action: string, write: boolean): CardUse => ({
  action,
  write,
  configured: false,
  entry: write ? { action, allowWrite: true } : action,
})

const exit = (name: string, when: string, effects: CardExit['effects']): CardExit => ({
  name,
  when,
  effects,
})

function agent(id: string, prompt: string, model: string, parts: Partial<CardAgent>): CardAgent {
  return {
    id,
    prompt,
    runsWhere: 'default',
    where: { providerConfig: { model } },
    uses: [],
    exits: [],
    advanced: {},
    ...parts,
  }
}

const CI_FAILED = [{ field: 'conclusion', op: 'eq' as const, value: 'failure' }]
const CHANGES_REQUESTED = [{ field: 'state', op: 'eq' as const, value: 'changes_requested' }]

export const FLOW_AGENTS: FlowCatalogAgent[] = [
  {
    id: 'refiner',
    name: 'Refiner',
    does: 'Escribe el plan técnico en el issue',
    default_column: { issue_status: 'todo', project: 'Refine' },
    arrive: { conditions: [], brief: 'Llega sin plan: escribí el plan antes del código.' },
    anywhere: [],
    agent: agent(
      'refiner',
      'Leé el issue y el código del repo.\nEscribí un plan accionable: archivos a tocar, criterios de aceptación y riesgos.',
      'claude-sonnet-5-5',
      {
        uses: [use('post_comment', true), use('update_issue_body', true)],
        exits: [
          exit('done', 'El plan está en el issue y no queda nada por preguntar.', [
            { kind: 'move', column: agentColumn('implementer') },
          ]),
          exit('needs_input', 'Falta una decisión que sólo una persona puede tomar.', [
            { kind: 'labels', add: ['blocked'], remove: [] },
          ]),
        ],
      },
    ),
  },
  {
    id: 'designer',
    name: 'Designer',
    does: 'Propone la pantalla antes del código',
    default_column: { issue_status: 'todo', project: 'Refined' },
    arrive: {
      conditions: [{ field: 'item.labels', op: 'contains', value: 'needs-design' }],
      brief: 'El issue pide diseño: proponé la pantalla antes de implementar.',
    },
    anywhere: [],
    agent: agent(
      'designer',
      'Proponé la interfaz que pide el issue con los componentes del repo.\nDejá capturas y decisiones en un comentario.',
      'claude-opus-5-5',
      {
        uses: [use('post_comment', true), use('view_image', false)],
        exits: [
          exit('done', 'La propuesta está en un comentario.', [
            { kind: 'labels', add: [], remove: ['needs-design'] },
            { kind: 'move', column: agentColumn('implementer') },
          ]),
        ],
      },
    ),
  },
  {
    id: 'implementer',
    name: 'Implementer',
    does: 'Escribe el código y abre el PR',
    default_column: { issue_status: 'in_progress', project: 'Build' },
    arrive: {
      conditions: [{ field: 'item.labels', op: 'notContains', value: 'blocked' }],
      brief: 'Tiene plan: implementalo y abrí el PR.',
    },
    anywhere: [
      { triggers: ['ci'], conditions: CI_FAILED, brief: 'El CI del PR quedó en rojo: arreglalo.' },
      {
        triggers: ['pr_review'],
        conditions: CHANGES_REQUESTED,
        brief: 'El review pidió cambios: aplicalos.',
      },
    ],
    agent: agent(
      'implementer',
      'Implementá el plan del issue en una rama nueva.\nCorré lint y tests antes de abrir el PR.',
      'claude-opus-5-5',
      {
        uses: [use('post_comment', true), use('pr_checks', false)],
        exits: [
          exit('done', 'El código está listo y los tests pasan.', [
            { kind: 'deliver_pr', then: agentColumn('reviewer'), timeout: '30m' },
          ]),
          exit('blocked', 'No se puede seguir sin una persona.', [
            { kind: 'labels', add: ['blocked'], remove: [] },
          ]),
        ],
      },
    ),
  },
  {
    id: 'reviewer',
    name: 'Reviewer',
    does: 'Revisa el PR contra el plan',
    default_column: { issue_status: 'in_review', project: 'Review' },
    arrive: { conditions: [], brief: 'Hay PR: revisalo contra el plan.' },
    anywhere: [],
    agent: agent(
      'reviewer',
      'Revisá que el PR cumpla el plan y los criterios.\nComentá sólo lo que bloquea o es un bug.',
      'claude-sonnet-5-5',
      {
        uses: [use('review_pull_request', true), use('pr_checks', false)],
        exits: [
          exit('approved', 'El PR cumple el plan y no tiene bugs.', [{ kind: 'nothing' }]),
          exit('changes', 'Hay algo que bloquea o un bug.', [
            { kind: 'move', column: agentColumn('implementer') },
          ]),
        ],
      },
    ),
  },
  {
    id: 'e2e',
    name: 'E2E',
    does: 'Prueba el cambio en un navegador',
    default_column: { issue_status: 'in_review', project: 'Review' },
    arrive: {
      conditions: [{ field: 'item.labels', op: 'contains', value: 'e2e-test' }],
      brief: 'Pidieron prueba en navegador: probá lo que promete el PR.',
    },
    anywhere: [],
    agent: agent(
      'e2e',
      'Levantá la app del PR y probá lo que promete.\nAdjuntá capturas y un veredicto.',
      'claude-sonnet-5-5',
      {
        uses: [use('post_comment', true), use('view_image', false)],
        exits: [
          exit('passed', 'Lo que promete el PR funciona.', [{ kind: 'nothing' }]),
          exit('failed', 'Algo de lo que promete no funciona.', [
            { kind: 'move', column: agentColumn('implementer') },
          ]),
        ],
      },
    ),
  },
]
