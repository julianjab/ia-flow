/**
 * Un evento contra la fuente de un ámbito, en seco (T180 B5): qué flujos correrían, cuáles no y
 * por qué, y los pasos de los que corren. Es `Engine.explain` —la misma cascada que `dispatch`—
 * sobre un engine armado sólo con esa fuente (la guardada o con un borrador aplicado), sin store
 * de ejecuciones, sin bus que alguien escuche y sin capacidades: un `whenText` no se evalúa (no
 * llama a ningún modelo) y lo que lo tiene no corre, con ese motivo. No corre nada.
 */
import {
  Action,
  createEvent,
  type DispatchDecision,
  EmitAction,
  EmitStep,
  Engine,
  EventBus,
  FunctionAction,
  HttpAction,
  HttpStep,
  isAgent,
  ParallelGroup,
  PauseAction,
  type Pipeline,
  type Runnable,
  type TextClassifier,
} from '@ia-flow/agent-engine'
import { type Catalogs, SourceBuilder, type SourceDocs } from '@ia-flow/agent-engine-definitions'
import type { DryRunDecision, DryRunStep } from '@ia-flow/shared'
import { withScope } from '../engine/withScope.js'
import { relocated } from './blockDocs.js'

/** En seco no se le pregunta a un modelo: lo que tiene `whenText` no corre, y lo dice. */
const NO_TEXT_CLASSIFIER: TextClassifier = {
  classify: async () => ({
    matches: null,
    reason: 'en la prueba en seco no se evalúa el whenText (lo decide un modelo al correr)',
  }),
}

/** El tipo de un paso, como lo escribe el YAML. */
export function stepType(step: Runnable): DryRunStep['type'] {
  if (isAgent(step)) return 'agent'
  if (step instanceof ParallelGroup) return 'parallel'
  if (step instanceof PauseAction) return 'pause'
  if (step instanceof EmitAction || step instanceof EmitStep) return 'emit'
  if (step instanceof HttpAction || step instanceof HttpStep) return 'http'
  if (step instanceof FunctionAction) return 'function'
  if (step instanceof Action) return 'action'
  return 'step'
}

const stepsOf = (pipeline: Pipeline): DryRunStep[] =>
  pipeline.do.map((step) => ({ id: step.id ?? '', type: stepType(step) }))

/** La fuente `docs` (ya válida) armada como la monta el runner: sus flujos con `scope.projectId`. */
function buildSource(docs: SourceDocs, catalogs: Catalogs) {
  const scoped = withScope(
    { version: () => 'dry-run', read: () => relocated(docs) },
    {
      projectId: docs.id,
    },
  ).read()
  return new SourceBuilder(catalogs).build(scoped)
}

/** Un engine sólo con la fuente `docs`, sin store, sin capacidades y sin clasificador: para
 *  `explain`/`select`, nunca para despachar. Lo usan el dry-run y el replay de un ámbito. */
export function dryRunEngine(docs: SourceDocs, catalogs: Catalogs): Engine {
  return new Engine({
    bus: new EventBus(),
    pipelines: buildSource(docs, catalogs),
    textClassifier: NO_TEXT_CLASSIFIER,
    limits: false,
  })
}

/** Lo que harían los flujos de `docs` que escuchan `type` con este payload. */
export async function dryRun(
  docs: SourceDocs,
  catalogs: Catalogs,
  event: { type: string; payload: Record<string, unknown> },
): Promise<DryRunDecision[]> {
  const engine = dryRunEngine(docs, catalogs)
  const domainEvent = createEvent(event.type, event.payload, { scope: { projectId: docs.id } })
  const decisions = await engine.explain(domainEvent)
  const running = new Map((await engine.select(domainEvent)).map((p) => [p.id, p]))
  const names = new Map(docs.pipelines.map(({ doc }) => [doc.id, doc.name]))
  return decisions.map((decision: DispatchDecision) => {
    const pipeline = running.get(decision.pipelineId)
    const name = names.get(decision.pipelineId)
    return {
      flow_id: decision.pipelineId,
      ...(name ? { name } : {}),
      verdict: decision.verdict,
      ...(decision.reason ? { reason: decision.reason } : {}),
      ...(decision.verdict === 'ran' && pipeline ? { steps: stepsOf(pipeline) } : {}),
    }
  })
}
