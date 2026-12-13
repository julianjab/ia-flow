# PRD — Bloques de ia-flow: un motor para claw-agents y pulse-flow

Estado: aprobado el 13 dic 2026 (P2250): en construcción, ver el ADR junto a este documento y el plan en §6.
Pedidos: P2239, P2241, P2242, P2247, P2250.
Especificación extendida (con ejemplos YAML y el mapa de cobertura): https://claude.ai/artifact/Y2kE5wyKXrABGyRZu2yXUM
(organización Personal; privado).

## 1. Problema

Hoy conviven cuatro lenguajes de "cuando X, si Y, hace Z" que no se referencian entre sí:

1. Las filas `when` del engine de ia-flow (`field/op/value` con `logic` encadenado sin precedencia).
2. Los eventos derivados escritos en TypeScript dentro del intake del runner (`issue.child_closed`,
   `issue.unblocked`, `issue.pr_conflict`, `issue.base_merged`, `issue.blockers_refined`,
   `issue.related_merged`, `issue_comment.held`): unas 900 líneas que mezclan la regla con el I/O.
3. Las decisiones del dashboard de la web (`apps/web/.config/dashboards/*.yaml`), con el mismo formato de
   filas pero sin relación con las del runner.
4. Las automatizaciones de pulse-flow (pulse-term, Rust): `when`/`if`/`do`, límites, ámbitos, `flow.emit`,
   `flow_events` declarados por cada plugin, prueba contra el último evento, frase generada.

Consecuencias observadas:

- Una condición no se puede nombrar ni reusar: se copia (anclas YAML, o a mano). En la config de
  producción de `ai-development-flow` el trío de regex "comentario humano" está seis veces y "repo
  frontend" once, con tres variantes distintas.
- El evento es un string sin schema. Un typo en un `field` (`item.lables`) no se detecta al cargar y
  `notContains` devuelve verdadero siempre.
- Un evento de negocio nuevo exige código en el runner, no config.
- El documento de un agente mezcla qué es (prompt, provider, tools), cuándo corre (`when`, `whenText`,
  `injects`) y qué pasa después (`routes`, `onError`). Las rutas se resuelven en una cascada de cuatro
  niveles (proyecto, pipeline, agente, paso) con overrides `null`.
- pulse-flow y ia-flow son dos motores con el mismo modelo conceptual y cero piezas comunes.

## 2. Decisión

Un **único motor de bloques** (nuevo `packages/agent-engine` v3, TypeScript, junto al actual) reemplaza:

- el engine que usa el runner de `ai-development-flow` (deploy en `la-haus/claw-agents`,
  `agents/ai-development-flow/config`), con **toda** su config actual corriendo por adaptador mientras se
  reescribe;
- el motor de automatizaciones de pulse-flow (`crates/flow` de pulse-term y su plugin `plugins/flow`):
  las automatizaciones, ámbitos, monitores, `flow.emit`, `flow.session` y la prueba con el último evento
  pasan a correr sobre este engine.

No se reescribe en otro lenguaje: el engine no gasta CPU (espera modelos y GitHub), las acciones de un
deploy son TS dentro de la config, y el contrato con la web es Zod. Se reusa sin tocar la periferia
(`packages/github`, `local`, `providers`, `slack`, `shared`, `telemetry`): son I/O, independientes del
modelo. Ver la discusión de refactor vs. reescritura en la especificación.

## 3. El modelo

Regla única: **todo lo que puede repetirse tiene nombre; todo lo que tiene nombre tiene tipo y se
referencia** (por id en un slot tipado, `agent: refiner`, `policy: x`; o con `{ ref: id }` dentro de una
condición).

| Bloque | Qué es | Reemplaza a |
| --- | --- | --- |
| `event` | Tipo de evento con schema del payload, origen (`intake`, `derivation`, `agent`, `flow`, `external`), sujeto, actor, `label` y `phrase` | Strings sueltos; `payload.ts` del intake; `flow_events` de pulse-term |
| `condition` | Predicado con nombre: árbol `all`/`any`/`not`/`ref` con hojas `field/op/value|valueFrom` (los 13 operadores de hoy) y la hoja semántica `whenText`. Puede declarar `on` (sobre qué eventos vale) | Filas planas con `logic`; anclas YAML; `if` de pulse-flow; decisiones del dashboard |
| `derivation` | `on` + `when` + `enrich` (código con schema) + `target`/`for_each` + `require` + `emit` + `payload`; `extends` | Las nueve pipelines `resolve_task` con flags `notify*`, `unblockDependents`, `childPrdOn`, `refinedStatuses`, `pullRequestsWithoutIssue` |
| `agent` | Capacidad pura: `run` (providers con `when`, prompts, `input`), `tools`, `live` (`injects`, `waits`, `onStart`), `report`, `exits` con schema y `default` opcional. **Sin `when` ni `routes`** | El `AgentDoc` actual |
| `action` | Código con `input` y **`output`** declarados, `description`, `options`, `allowWrite` | Igual que hoy más el schema de salida |
| `flow` | `on`, `when`, `policy`, `do` (pasos `agent`, `action`, `emit`, `wait`, `parallel`, `choose`), `outcomes` | Pipelines; automatizaciones de pulse-flow |
| `policy` | `exclusive`, `ifRunning`, `interruptOn`, `ifPaused`, `ifQueued`, `supersedes`, `maxRuns`, más `per_hour`, `one_per` y anti-tormenta (de pulse-flow) | Flags en cada pipeline; `limits` y reglas "Siempre" de pulse-flow |
| `command` | Botón para una persona: `label`, `available` (condición), `input`, `confirm`, `steps` | `taskActions` del project.yaml; "Te toca" de pulse-term |
| `decision` | Fila del dashboard que referencia condiciones | `decisions` de la web |

Reglas de composición:

- **Las salidas de un agente son eventos** `agent.<id>.<salida>` con el payload de su tool `submit_<x>`.
  Dos nombres reservados los decide el engine: `failed` e `interrupted`. Reemplazan a `onError` y
  `onInterrupt`. Agotar `maxRuns` no es una salida del agente sino de la pipeline (de su política):
  el engine publica `pipeline.<id>.exhausted`, que reemplaza a `onExhausted`.
- **Lo que el flujo que lanzó al agente atiende en `outcomes`, no lo atiende el `default` de la salida.**
  `outcomes.<x>: end` reclama sin hacer nada. Una regla en lugar de la cascada de cuatro niveles.
- **El resultado de una acción no es un evento**: vive en `steps.<id>` dentro de la corrida. Si algo más
  debe reaccionar, `emit` explícito.
- `report` corre antes de publicar la salida (misma garantía de orden que hoy).
- Enriquecedores (`resolve_task`, `parent`, `dependents`, `sibling_prs`, `related_prds`, `blockers`,
  `child_prd`) son código con schema de salida. Regla nueva sobre ellos = YAML; enriquecedor nuevo = código.

## 4. Alcance

### Debe cubrir (sin excepción)

Todo lo que hoy usa la config de producción de `ai-development-flow`: 30 pipelines, 11 agentes (más el
asistente de diseño), 15 acciones TS propias, 11 `taskActions`, el intake con sus 13 pipelines, `repos/`,
`project.yaml` (board, stacking, Slack de reviews, systemPrompts, onError, onInterrupt), `runner.yaml`
(providers, MCP, mcpHost, engine, retrospective, capabilities, sources); lo que trae el runner
(capacidades `whenText`, `fileFocus`, `branchName`, `assistant`; retrospectiva; pausas persistidas,
comentarios retenidos, reentrega, reintentos transitorios, worktrees); las 13 decisiones del dashboard;
y lo de pulse-flow: automatizaciones, pares "al quitarlo", ámbitos, monitores, límites, `flow.emit`,
`flow.session`, `auto test`, `auto runs`, frase generada, sugerencias de plugins y las de fábrica.
El mapa completo "hoy → dónde queda" está en la especificación.

### Fuera de alcance

- Cambiar el runtime de pulse-term fuera del motor de flujo (pulse-termd, la GUI, los demás plugins).
- Portar la periferia de ia-flow a otro lenguaje.
- Que el CRM de subscriptions corra sobre este engine. Con el CRM se comparte **la especificación**
  (AST de condiciones, formato de catálogo de eventos) y una suite de conformidad, no código.

## 5. Implicaciones para pulse-term (a resolver)

Hoy pulse-flow es Rust, dentro de pulse-term, con dos reglas del repo que chocan con esta decisión:
"el daemon es chico y no se cae: sin GPU, sin red y sin LLM" y "pulse-term no conoce a sus clientes".
Opciones abiertas:

1. **pulse-flowd pasa a ser un proceso del engine de ia-flow** (Bun) que pulse-term lanza como plugin
   (la op `run`, `flow_socket`), igual que hoy lanza `pulse-iaflowd`. pulse-termd no cambia; el motor
   Rust de `crates/flow` se retira. Las automatizaciones (`automations.json`) se convierten a `flows/`.
2. El engine se expone como librería y pulse-term lo embebe. Descartado a priori: mezcla runtimes.
3. Los dos motores conviven con el mismo formato de archivo. Descartado: es lo que se quiere dejar atrás.

Preguntas que esto deja para Julián: dónde vive la config de pulse-flow (archivo por repo personal,
`~/.config`), qué pasa con lo que pulse-flow hace sin LLM y con costo cero en reposo (el engine de ia-flow
corre siempre), y si `flow.session` (abrir una sesión de Claude Code con perfil de `tools`) se modela como
un provider `claude-cli` del engine.

## 6. Plan

1. Catálogo de eventos con schema y validación de todos los `when` al cargar (sin cambio de
   comportamiento; destapa typos). ~2 días.
2. Condiciones con nombre y árbol en `packages/rules`; extracción de las repetidas; la web las consume.
   ~2 días.
3. Políticas con nombre y paso `choose`. Mecánico.
4. Core nuevo: salidas como eventos y `outcomes`; adaptador que lee `routes` viejos como `exits.default`
   y los `null` como `outcomes: end`. 1–2 semanas. La config de producción corre sin tocarse.
5. Derivaciones: un módulo del intake a la vez (`held`, `parent`, `dependents`, `siblings`, `related`,
   `blockers`). Varias semanas, incremental.
6. pulse-flow sobre el engine (opción 1 de §5), una vez estable en claw-agents.

Red de seguridad: **replay**. El runner guarda cada evento. Se reproducen las últimas semanas contra el
engine viejo y el nuevo y se comparan las decisiones de despacho (flujo, agente, salida reclamada). Diff
vacío = condición para el cambio de producción.

## 7. Riesgos

- Exceso de genericidad: si todo es evento, leer "qué pasa después del review" exige seguir referencias.
  Mitigación: el grafo de refs se valida y se dibuja en la web; `flow` sigue siendo la unidad de lectura.
- Dos formas conviviendo (vieja por adaptador, nueva) durante meses en claw-agents.
- Segundo sistema: comportamientos operativos que no están en el modelo pero sí en la experiencia
  (pausas, interrupciones, retenidos, reentrega, apilado de ramas). Los tests actuales son la
  especificación de eso, no código a conservar.
- pulse-term pierde un motor sin LLM y sin runtime externo; ver §5.

## 8. Referencias

- Config de producción: `la-haus/claw-agents`, `agents/ai-development-flow/config` (repo privado).
- pulse-term: `docs/flow.md`, `crates/flow`, `plugins/flow` y los `flow_events` del
  `pulse-term-plugin.toml` de cada plugin.
- CRM de subscriptions (repo privado de La Haus): su catálogo de eventos con schema JSON, su árbol de
  condiciones (`ConditionGroup`/`ConditionLeaf`), sus workflows y su planificador en seco (dry run).
- Referentes externos evaluados: AWS EventBridge + Schema Registry, Home Assistant (blueprints), XState
  (guards y actions nombradas), CEL vs JSONLogic (se eligió AST canónico con azúcar textual opcional).
