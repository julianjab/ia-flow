<!-- GENERADO por scripts/sync-plugin-docs.ts desde packages/agent-engine/core/CLAUDE.md. No editar: cambiá la fuente y corré `bun run plugin:sync`. -->

# @ia-flow/agent-engine

Harness domain-agnostic para componer agentes en pipelines que reaccionan a eventos
(GitHub, Slack, cron, un pedido de viaje — lo que sea). Ver `README.md` para el contrato
completo; esto es guía específica para trabajar en el código del paquete.

## Qué es y qué NO es este paquete

Es **contrato puro, sin I/O**: interfaces y clases (`DomainEvent`, `EventBus`, `Condition`,
`Runnable`, `Agent`, `Pipeline`, `Engine`, `AgentDefinitionProps`, `Provider`,
`ProviderRegistry`, `ToolRegistry`, `SchemaTool`, `Action`, `PipelineSource`, la cascada de rutas). Las
dependencias runtime son `zod` — la usan `SchemaTool`, `Action`, el `input` de `Agent` y los
schemas de `submit_*`; es validación pura en memoria — y `@ia-flow/telemetry` (trazas y logs
por las APIs de OpenTelemetry; ver "Telemetría" abajo), que sin un SDK registrado es no-op sin
I/O. Ninguna rompe la regla de abajo. No sumes otra sin una razón igual de fuerte — y nunca un
SDK de OTel: eso lo elige la app.

La regla NO es "nada que mencione un LLM" — `Agent` sabe
que existe un `prompt`, `systemPrompts`, sus salidas; eso es dominio, no infra, porque es
TypeScript puro sin `fetch` ni credenciales. La línea real es **contrato vs. implementación
con I/O real**: un `Provider` CONCRETO que le pega a la API de Anthropic/OpenAI/lo que sea
(hace `fetch`, lee `process.env`, maneja retries) es infra — vive en su propio paquete
(`@ia-flow/provider-anthropic-api`), nunca en `src/` de ESTE paquete. Antes de agregar algo acá,
preguntate: ¿esto compila sin tocar la red ni el filesystem? Si la respuesta es no, no va acá.

## Estructura

```
src/
├── agent/
│   ├── Agent.ts             un Runnable respaldado por un LLM: provider + render + tools + turno
│   ├── AgentDefinition.ts   AgentDefinitionProps + tipos (SystemPromptRef, Tool, McpServerRef, ...)
│   ├── TurnProtocol.ts      cómo termina un turno: submit_*/fail_turn/yield_turn → AgentRunResult
│   ├── SubmitTool.ts, FailTool.ts, YieldTool.ts   las tools con las que el modelo cierra su turno
│   ├── PromptRenderer.ts    {{path}} + system prompts (SystemPromptCatalog, puerto)
│   ├── Toolset.ts           tools + acciones (guarda de escritura) + nombres únicos
│   ├── Provider.ts          Provider (interfaz) + ProviderRegistry + providerRegistry (singleton)
│   ├── ToolRegistry.ts      base genérica de registry de Tool con AUTO-REGISTRO por clase
│   ├── SchemaTool.ts        base de Tool con input declarado como z.strictObject (valida + JSON Schema)
│   └── tests/
├── capability/
│   ├── Capability.ts        lo que el engine le pide a un modelo: nombre + input/output (zod)
│   ├── Capabilities.ts      corre el `Runnable` enchufado a cada una (`ctx.capabilities`)
│   └── tests/
├── condition/
│   ├── Condition.ts, Conditional.ts, EventFilter.ts
│   ├── TextClassifier.ts, CapabilityTextClassifier.ts   el gate semántico (`whenText`)
│   └── tests/
├── events/
│   ├── DomainEvent.ts, EventBus.ts
│   └── tests/
├── pipeline/
│   ├── Pipeline.ts          fachada: props, execute; compone las cuatro de abajo
│   ├── PipelineTrigger.ts   qué eventos la arrancan (EventFilter + scope + enabled)
│   ├── PipelineGraph.ts     el grafo, analizado una vez: agentes, pausas, destinos, validación
│   ├── StepRunner.ts        corre un paso, su salida (report + destinos) y su onError
│   ├── ExitEvents.ts        publica cómo terminó un agente: agent.<id>.<salida|failed|interrupted>
│   ├── DefaultFlow.ts       el default de una salida como flujo implícito agent-default/<id>/<salida>
│   ├── ExitDelegation.ts    qué salidas delega la ejecución a su flujo, y la corrida que publicó el evento
│   ├── Checkpoints.ts       guardar/retomar por dónde sigue una pausa
│   ├── transient.ts         qué error es de infraestructura (`transient: true`) y cuántos reintentos
│   ├── Runnable.ts          base de todo lo que vive en Pipeline.do[] (+ StepOutcome, Resumable)
│   ├── ParallelGroup.ts     varios pasos a la vez + veredicto combinado (`passed`/`failed`)
│   ├── ChooseStep.ts        alternativas de las que corre la primera cuyo `when` pasa
│   ├── MaxRuns.ts           el tope de corridas por task (`counts`, `resetOn`, `onExhausted`)
│   ├── tracing.ts           qué deja la Pipeline en la traza (opciones de @traced)
│   ├── tests/
│   └── actions/
│       ├── Action.ts         Action (input tipado) + BoundAction (bind) + AllowedAction (allowWrite)
│       ├── ActionTool.ts     una Action como tool de un agente
│       ├── Pause.ts          la pausa en curso (valor, serializable: toJSON/fromJSON)
│       ├── PauseAction.ts, EmitAction.ts, HttpAction.ts, FunctionAction.ts
│       ├── HttpStep.ts, EmitStep.ts, ActionStep.ts   con `{{...}}` resueltos al correr
│       └── tests/
├── template/
│   └── Template.ts          `{{path}}` al correr (render) y `{{vars.x}}` al leer (substituteVars)
├── routing/
│   ├── ExitRoutes.ts        END, ExitRoutes, resolveRoutes (la cascada), submitSchemaFor
│   └── tests/
├── engine/
│   ├── Engine.ts            fachada: start, dispatch, tick, select
│   ├── DispatchPlanner.ts   qué pipelines corren para un evento (y la de un checkpoint)
│   ├── ExecutionCoordinator.ts  el evento frente a la ejecución de su task (inject, wake, ifRunning, vencer)
│   ├── Revalidation.ts      al tomar su turno, una regla que esperó vuelve a pasar su `when` (revalidate)
│   ├── RunLauncher.ts       lanzar corridas (esperadas con AggregateError, o desacopladas)
│   ├── TransientRetries.ts  reintentar más tarde las corridas que fallaron por infraestructura
│   ├── Redelivery.ts        re-despachar lo inyectado que nadie leyó
│   ├── Execution.ts         UNA ejecución: ciclo de vida + ExecutionRecord + ExecutionJournal
│   ├── Inbox.ts             lo que le llega a una ejecución (entregado / no aceptado)
│   ├── ExecutionStore.ts    una por task + tope + ifPaused + recuperación, sobre un repositorio
│   ├── ResumeLimits.ts      cuándo y cuántas veces se retoma lo que el proceso cortó (espera + escalón)
│   ├── ExecutionScheduler.ts, KeyedQueue.ts, Semaphore.ts   turno por task + tope global
│   ├── ExecutionRepository.ts   el puerto de persistencia (síncrono)
│   ├── RunCounter.ts, InMemoryRunCounter.ts   dónde se cuentan las corridas de `maxRuns`
│   ├── InMemoryExecutionRepository.ts, InMemoryExecutionStore.ts
│   ├── PipelineSource.ts    la fuente del roster (interfaz) y StaticPipelineSource
│   ├── tracing.ts           qué deja el despacho en la traza (opciones de @traced/@tagged)
│   └── tests/               … + tracing.test.ts (la forma de la traza de un evento)
├── testing/                 suites de contrato (`@ia-flow/agent-engine/testing`) para adaptadores
├── index.ts
└── tests/                index.test.ts
```

Los examples (los tres casos de uso que motivaron el paquete) NO viven acá — ver
"Por qué los examples no viven adentro de este paquete" en `README.md`. Quedaron en el repo
ia-tools (`examples/`, gitignoreado, no migrados), porque combinan este paquete con
`@ia-flow/provider-anthropic-api`, y ese paquete depende de éste — meterlos adentro crearía una
dependencia cíclica entre workspaces.

### `Runnable` — la base única de `Pipeline.do[]`

Antes había dos contratos separados: `PipelineAction` (lo que vivía en `do[]`) y `Agent`
(resuelto por id vía un `AgentRegistry`, puenteado por un `AgentAction`). Se colapsaron en
uno: `Runnable` es la base, `EmitAction`/`HttpAction`/`FunctionAction` la extienden para
pasos genéricos, y `Agent` la extiende directo para pasos respaldados por LLM — sin
indirección de por medio. `AgentAction`, `AgentRegistry` y `functionAgent` ya NO EXISTEN:
reusar el mismo agente en dos pipelines es, como con cualquier otro objeto TS, importar la
misma instancia dos veces; un paso determinístico nombrado es un `FunctionAction` (con su
propio `when`/`id`), no un "agente" fingido.

`isAgent(step)` (en `Pipeline.ts`) es el type guard para distinguir un `Agent` de un
`Runnable` genérico dentro de un `do[]` construido dinámicamente (mira `step.kind`).

**La pipeline pregunta capacidades, no clases.** `Runnable` declara cuatro puntos de extensión con
default neutro: `kind` (`agent`/`action`, para la traza), `exitRoutes` (un paso que elige
salidas), `asResumable()` (un paso que pausa y se reanuda por ramas) y `outcome(output)` (cómo la
pipeline lee lo que devolvió `run`: output, salida elegida o pausa). `Agent` y `PauseAction` los
sobreescriben; `PipelineGraph`, `StepRunner` y la traza no hacen `instanceof`. Un tipo de paso
nuevo que elige salidas o pausa entra sin tocar `Pipeline` (ver `PipelineGraph.test.ts`).

### Una clase con comportamiento por archivo

Cada clase con comportamiento vive en su propio archivo (los tipos, interfaces y funciones
puras pueden compartirlo). La excepción es `BoundAction`, en `Action.ts`: extiende `Action` y
`Action.bind` la construye, y partir ese ciclo en dos módulos ESM cae en TDZ según el orden de
carga. `AllowedAction` es un envoltorio sin comportamiento.

## Tests — en un `tests/` DENTRO de cada carpeta, no colocados ni en un árbol aparte

Cada carpeta de `src/` que tiene código tiene su propia subcarpeta `tests/` al lado — NO
`Agent.test.ts` junto a `Agent.ts` (colocado), y NO un árbol `tests/` separado en la raíz
del paquete que espeje a `src/` (esquema anterior, se descartó). `src/agent/tests/Agent.test.ts`
prueba `src/agent/Agent.ts`; un archivo nuevo en `src/foo/Bar.ts` implica crear
`src/foo/tests/Bar.test.ts`.

El import al módulo que prueba es siempre `../Bar.js` (un nivel arriba de `tests/`, directo
al hermano); un import a OTRO módulo del paquete sale desde ahí con la profundidad relativa
que corresponda (ej. `src/pipeline/actions/tests/EmitAction.test.ts` importa
`../../../events/DomainEvent.js`). Nunca importa desde otro archivo de test.

`vitest.config.ts` mira `src/**/tests/**/*.test.ts`. Correr con
`bun run --filter @ia-flow/agent-engine test` (o `bun run test:agent-engine` desde la raíz).

## TypeScript — source-only

El paquete no se compila: los `exports` de `package.json` apuntan a `src/*.ts` y quien lo
consume (Bun, vitest) lee el TypeScript directo. No hay `dist/` ni `tsconfig.build.json`.

- **`tsconfig.json`** — el del editor y de `typecheck` (`tsc --noEmit`). Extiende
  `../../../tsconfig.base.json` (raíz del repo) e incluye sólo `src` (que ya trae sus `tests/`
  anidados). Una opción de compilador que aplica a todo el monorepo va en el base, no acá.

## `DomainEvent<any>` en las firmas del harness — no es un descuido

`EventBus`, `Engine`, `Pipeline` y `PipelineExecutionContext` tipan sus eventos como
`DomainEvent<any>`, no como `DomainEvent` a secas (que resuelve al default
`DomainEvent<Record<string, unknown>>`). El harness no le exige forma al `payload` — eso
es conocimiento de cada `Agent` de dominio (`GithubIssuePayload`, `SlackMessagePayload`,
`TripRequestPayload`, ...). Si el genérico quedara en su default, cualquier evento creado
con `createEvent<TripRequestPayload>(...)` dejaría de ser asignable a las firmas internas
del motor — que es justo el caso de uso central del paquete. Si tocás una de esas firmas,
mantené `DomainEvent<any>`.

## `ToolRegistry<TArgs>` — auto-registro de `Tool` por clase, no un array a mano

Nace de portar `@ia-flow/github-tools` (y después `fs-tools`) a clases: cada dominio de tools
(GitHub, filesystem, lo que sea) tiene su propio registry (`GithubToolRegistry`,
`FsToolRegistry`) que resuelve tools por nombre — mismo contrato que `ProviderRegistry`
(`get`/`resolve`), pero para tools que un consumidor NO instancia a mano, sino que se
auto-registran al definirse.

El patrón: una tool concreta extiende una clase base DEL DOMINIO (`GithubTool`, `FsTool` — no
viven acá, cada paquete de tools define la suya con SU lógica compartida); el registro
(`SuRegistry.register(SuTool)`) vive CENTRALIZADO en `SuRegistry.ts`, una línea por tool,
DESPUÉS de la declaración de la clase — no repartido en cada archivo de tool. La forma "más
auto" (cada tool se registra sola al final de su propio archivo) se probó y se descartó: crea
una dependencia circular real con el archivo del registry (que a su vez necesita importar los
archivos de tools), y en ESM eso cae en TDZ — la clase del registry todavía no terminó de
inicializarse en el punto donde el archivo de la tool, importado a mitad de esa evaluación,
intenta usarla. `new SuRegistry(...)` instancia recién ahí todo lo registrado. Agregar una tool
nueva nunca toca la lógica de construcción del registry (`ToolRegistry`, acá) — sólo el archivo
de la tool nueva, el barrel `tools/index.ts`, y una línea de `.register(...)` en `SuRegistry.ts`.

**El único punto no-obvio**: `protected static registeredTools` se declara en la base
(`ToolRegistry`) pero cada subclase concreta TIENE QUE redeclararlo (`protected static
registeredTools: ToolConstructor<[TusArgs]>[] = [];`) — un `static` de la base es una única
propiedad compartida por prototype chain; sin la redeclaración, dos dominios distintos
terminarían empujando a la MISMA lista. El test que lo prueba (`ToolRegistry.test.ts`, "dos
subclases que redeclaran su propio registeredTools NUNCA comparten lista") es el que hay que
mirar si esto se rompe.

**Riesgo conocido, sin guarda en runtime**: si una subclase nueva se OLVIDA de redeclarar
`registeredTools`, `register()` no tira — empuja en silencio a la lista de la BASE, compartida
por cualquier otro dominio que tampoco la haya redeclarado. No hay ningún chequeo (`Object.
hasOwn(this, 'registeredTools')` u otro) que lo detecte hoy; queda como algo a mirar si un
registry nuevo aparece con tools de otro dominio mezcladas.

`static register()` usa `this.registeredTools` con `this` POLIMÓRFICO a propósito (la subclase
real que llamó `.register`) — de ahí el `biome-ignore lint/complexity/noThisInStatic` puntual:
el fix automático de biome ("usar el nombre de la clase") rompería justo el aislamiento que
este diseño busca.

## `SchemaTool<S>` — el input de una tool se declara una vez, en zod

El input de una `Tool` lo escribe el MODELO, nunca un caller de confianza — y `AnthropicProvider`
se lo pasa a `handler` tal cual. Antes cada tool mantenía a mano una `interface` TS y un
`inputSchema` JSON que podían divergir, y nada validaba en runtime (un `fs_edit` sin `newString`
escribía el literal "undefined" en el archivo). `SchemaTool` junta las tres cosas: la subclase
declara `input` (un `z.strictObject`), implementa `execute(input: z.infer<S>)`, y la base deriva
`inputSchema` (`z.toJSONSchema`, sin `$schema`) y valida en `handler` antes de llamar a `execute`.

- `handler` es `async` y RECHAZA con `z.prettifyError` si el input no valida — `AnthropicProvider`
  ya convierte cualquier rechazo de un handler en un `tool_result` con `is_error: true`, así que
  el modelo ve qué campo falló y se corrige solo.
- `ToolInputSchema` fuerza `strictObject` a nivel de tipo: claves que el modelo invente se
  rechazan en vez de descartarse en silencio.
- **Un objeto anidado que llega como string se repara antes de rechazar** (`nestedInput.ts`): el
  objeto serializado (`"{\"text\": …}"`) o con el `<parameter name="x">` de la sintaxis de tool
  use filtrado. Pasa sobre todo con `submit_done.result.text` de un modelo chico (el `file-focus`
  en Haiku: 39 de 53 submits fallidos); sin esto el modelo reintenta el request entero. Sólo los
  campos de primer nivel que son objetos, y lo reparado se vuelve a validar: si no cumple, el
  error es el original.
- `inputSchema` es un getter perezoso, no un field: `input` es un field de la SUBCLASE, que
  todavía no está asignado cuando corre el constructor de la base.
- La interfaz `Tool` no cambia: un consumidor puede seguir implementándola a mano con JSON Schema
  plano (los fixtures de `ToolRegistry.test.ts` lo hacen). `SchemaTool` es opt-in.

## Salidas de un agente — `routing/ExitRoutes.ts`

Reemplaza a `exits`/`comment`/`emitOn` (el modelo de ia-flow). Un agente termina eligiendo una
SALIDA con una tool `submit_<salida>`, cuyo schema es el input de los pasos a los que lleva — ver
`submitSchemaFor`. Qué salidas hay y a dónde llevan se resuelve en cascada, **paso > pipeline >
agente**, con `resolveRoutes` (pura, sin I/O). El proyecto no es un nivel: atiende el `onError` y
el `onInterrupt` que nadie de la cascada define ni corta con `null` (`withProject`, origen
`project`), y nunca las salidas ni su reporte. Reglas que no son obvias al leer el código:

- **`firstMatch: true` hace de `do` una lista de alternativas.** Corre sólo el primer paso cuyo
  `when`/`whenText` pasa, y al reanudar una pausa de ese paso no sigue con los demás (el checkpoint
  guarda `resumeAt = do.length`). Sin esto, los pasos corren en orden y una pausa reanudada sigue
  con los siguientes — con condiciones evaluadas contra el evento que la despertó.
- **Un `ChooseStep` es lo mismo como un paso más** (`alternatives` es su señal, como `members` la
  de un grupo): `StepRunner.runChoice` corre la primera alternativa que pasa con `attempt`, así que
  ésa corre como cualquier paso (su span, sus salidas y destinos, su `onError`, su pausa) y en
  `steps.<id>` queda `{ chose }` (`null` si ninguna pasó). A diferencia de `firstMatch`, lo que
  sigue en `do[]` corre, también al reanudar la pausa de la alternativa elegida: el checkpoint
  guarda el índice del `choose` + 1, y `anchor` deja que la alternativa guarde su progreso como si
  fuera el paso. `PipelineGraph` recorre las alternativas (agentes, pausas, `onError`, qué puede
  pausar) y `Checkpoints.shape` las nombra: cambiar una cambia por dónde se sigue. Un `choose` no
  es un agente ni un grupo: no se interrumpe él, se interrumpe la alternativa que corre.
- **`whenText` es un gate impuro, aparte del `when`.** Un modelo decide si el evento cumple el
  criterio: el `TextClassifier` del engine pide la capacidad `whenText` (ver "Capacidades"). Lo evalúan el
  `DispatchPlanner` (el de una pipeline, sólo si ya pasó todo lo barato y ANTES de elegir la
  `exclusive`) y el `StepRunner` (el de un paso). Sin clasificador o sin veredicto, no corre:
  nunca se adivina. Una llamada por (evento, criterio). Una fuente no lo tiene (sería un modelo
  por evento), y una pausa o unos `injects` no lo evalúan (son sincrónicos).
- **El engine no sabe de proyectos: sabe de fuentes.** `PipelineSource` (`list`, `id`,
  `defaults`, `explainMismatch`) es todo lo que el planner necesita; "un proyecto" es cómo una
  app agrupa pipelines (ej. una carpeta YAML) y lo expone como una fuente — en código,
  `new StaticPipelineSource(pipelines, { id, defaults })`. Lo que el proyecto atiende
  (`ProjectDefaults`: `onError`, `onInterrupt`) es el `defaults` de la fuente.
- **Sólo el agente crea salidas** (vocabulario + `when`). Un override de una salida no declarada
  tira: un typo tiene que romper al construir, no quedar como config muerta.
- **Una salida puede tener campos propios** (`ExitRoute.input`): van en la raíz de `submit_<salida>`
  junto a `report` y los inputs de los destinos (`submitSchemaFor`; `report` está reservado) y
  viajan en el payload del evento `agent.<id>.<salida>`: es lo que un flujo que la escucha lee.
- **Las rutas base del agente sólo apuntan a acciones.** Encadenar agentes se declara en la
  pipeline (`routes.<agentId>`), donde se ve el grafo completo; si no, incluir un agente
  arrastraría el grafo de otros. `Agent` lo valida en su constructor.
- **Una salida sin `to` es sólo vocabulario** (ej. `comment-triage.actionable`): la pipeline
  tiene que ponerle destino o la construcción falla.
- **`report` corre ANTES que los destinos.** El siguiente agente (disparado por un cambio de
  status) lee los comentarios del issue; si la transición fuera primero, arrancaría sin ver el
  hallazgo que lo mandó ahí. Este orden vive en `StepRunner`, en un solo lugar.
- **Proyecto y pipeline sólo definen `onError`/`report`** (`ExitDefaults`): no conocen a los
  agentes, no pueden inventarles salidas.
- **Los loops no van por rutas.** `Pipeline` rechaza ciclos entre agentes; un "review → build"
  pasa por un evento (el cambio de status). El tope de profundidad del `Engine` NO lo frena: el eco
  de un webhook vuelve con `depth` 0. Lo que lo acota es `maxRuns` (ver "Ejecuciones").
- **Cómo terminó un agente se publica como evento** (`pipeline/ExitEvents.ts`, core v3 pieza P1):
  `agent.<id>.<salida>` entre el `report` y los destinos, con `{ agent, exit, pipeline, execution,
  payload, summary, claimed }` — `claimed` es si la pipeline le puso destino (`routes.<agente>`) o
  corre lo que el agente trae de base; `agent.<id>.failed` (con `error` y `handledBy`) antes del
  `onError`, salvo un transitorio que el engine reintenta; `agent.<id>.interrupted` (con lo de
  `steps.interruption`) antes del `onInterrupt`; `pipeline.<id>.exhausted` (`counter`, `max` y `trigger`: el `type` y el `payload` del evento que agotó el tope)
  antes del `onExhausted`. Nadie tiene que escucharlos: los destinos siguen corriendo en la misma
  ejecución. Son derivados del evento de la corrida (`depth + 1`, su `executionId`: no la esperan;
  del payload heredan la task, `INHERITED_PAYLOAD_KEYS`) y publicar nunca tumba la corrida. Sólo los agentes publican: un grupo transiciona, un miembro
  vota. `failed` e `interrupted` están reservadas: un agente no las declara (`Agent` tira).
- **El default de una salida es un flujo** (`pipeline/DefaultFlow.ts`, core v3 pieza P3): por cada
  salida cuyos destinos base (los del agente) no pausan, el engine arma una pipeline implícita
  `agent-default/<id>/<salida>` que escucha `agent.<id>.<salida>` con `when: claimed eq false` y
  corre esos destinos (`DefaultFlowStep`, con el input de `payload.<idDestino>`). Las lista
  `DefaultFlowsSource`, con la que el `Engine` envuelve a cada fuente: el planner, `explain` y un
  replay las ven como una pipeline más. Con el engine escuchando el bus (`start`), la ejecución
  les deja esos destinos (`ctx.defaultFlows`, `delegatesToFlow`): el flujo corre ANIDADO en el
  despacho del evento, que `ExitEvents` publica dentro de la corrida, y con el contexto de esa
  corrida (`ExitDelegation.rememberOuterRun`: su evento, sus `steps`, su ejecución) — mismo orden y mismo
  resultado que antes, pero visible como flujo. Sin engine escuchando (una pipeline suelta, un
  `dispatch` directo), la ejecución los corre como siempre. Un destino base que pausa (`wait-ci`)
  no va a flujo: una pausa sólo existe dentro de una ejecución; se queda ahí hasta que la
  migración lo mueva a `outcomes`.
- **El `onError` y el `onInterrupt` del proyecto también son flujos** (P3b): `DefaultFlowsSource`
  arma por fuente `project-default/<fuente>/failed` (sobre `agent.<id>.failed` de cada agente de
  sus pipelines) y `project-default/<fuente>/interrupted`, con `when: origin eq project` — el
  payload de esos eventos dice de qué nivel salió la ruta que cubre al agente (`origin`: step,
  pipeline, agent, project o `null`). `ProjectErrorFlowStep` corre el reporte del agente con el
  mapper `report` y los destinos con `input`, como lo hacía `runErrorRoute`: anidado tiene el
  `Error` real y el paso que falló (van en el registro de la corrida, `OuterRun`, no en el
  evento); re-despachado más tarde sólo tiene el mensaje. Los `onError`/`onInterrupt` de paso,
  pipeline y agente siguen en la ejecución. Una fuente sin `id` no tiene flujos del proyecto.

`PipelineGraph` valida todo el cableado al construir la pipeline con `resolveRoutes`. Lo del
proyecto llega en runtime vía `ctx.defaults` (`onError`/`onInterrupt`) y lo aplica `withProject`.
Los ciclos entre agentes se siguen rechazando: un agente no apunta a otro desde sus rutas base
(`Agent` lo rechaza), así que un ciclo sólo puede armarse con las rutas de la pipeline, que corren
enteras en la ejecución; un loop pasa por un evento.

**Un grupo `parallel` (`ParallelGroup`) corre varios pasos A LA VEZ** dentro de la misma ejecución
y combina su veredicto (`until: { all | any: [salidas] }`) en una de dos salidas propias, `passed`
o `failed`. Lo corre `StepRunner.runGroup` (`step.members` es la señal). Reglas no obvias:

- **Las salidas de un miembro son veredicto y reporte, nunca transición.** `PipelineGraph` las
  resuelve todas a `END` (`memberLayer`) aunque el agente declare destinos, y rechaza un
  `routes.<miembro>` con `to`: dos miembros moverían la tarjeta en sentidos opuestos. Cada miembro
  publica SU reporte; la transición es la del grupo.
- **Cuentan sólo los miembros que corrieron.** Uno salteado por su `when` no vota; si no corrió
  ninguno, no hay veredicto y no corre ninguna salida.
- **Un miembro que tira o termina sin salida** (`truncated`/`cancelled`) hace tirar al grupo, una
  vez: corre el `onError` de la cascada del grupo, no el de cada miembro. Se espera a todos antes:
  los que terminaron ya publicaron.
- **Interrumpido**, cada agente activo lee el aviso y cede; el grupo corre su `onInterrupt` UNA vez
  con `progress` = en qué quedó cada miembro.
- **Miembros consultivos** (`advisory: [ids]`): corren y publican su reporte, pero no votan
  (`verdict` los saltea) y si tiran o terminan sin salida sólo se loguea un warn. Para un
  verificador que todavía no es confiable como gate (un e2e contra un entorno compartido). Al menos
  uno tiene que votar, y `until` tiene que nombrar salidas de los que votan.
- **Un miembro no puede pausar** (`waits` incluido): el grupo no sabría por dónde seguir.
- **`ctx.lane`** = el id del miembro: la app lo usa para no darle a dos miembros el mismo terreno
  (un worktree que se prepara por evento).
- El loop sigue pasando por un evento: `failed` mueve la tarjeta, no apunta a otro agente.

**`onStart` de un agente corre como paso de la pipeline** (`ctx.runStep`, que pone
`Pipeline.execute`): respeta su `when` y abre su span, pero NO aplica ningún `onError` — si tira,
el agente no arranca y el error es del agente (su cascada). Suelto, fuera de una pipeline, corre
directo.

## Capacidades — `capability/`

Lo que el engine (o un paquete de infra) necesita de un modelo sin atarse a cuál: decidir un
`whenText`, enfocar un archivo largo (`fileFocus`, de fs-tools). Una `Capability` declara SÓLO el
contrato —`name`, `input` y `output` en zod— y la declara quien la consume. Quién la cumple es un
`Runnable` que la app enchufa por nombre en `EngineOptions.capabilities` (fijo, o una función que
resuelve en cada pedido: una fuente que se recarga). Sin nadie enchufado, la capacidad está
apagada y quien la pide degrada — nunca tira por eso.

- **`Capabilities.invoke(capability, input)`** corre el `Runnable` fuera de toda pipeline y
  ejecución: un evento `capability.<nombre>` cuyo payload es el input (un prompt lo lee como
  `{{campo}}`), y el input también como `input` del paso. Valida la salida contra `output`.
  Con `{ onText }` (tercer argumento) el texto del modelo sale en vivo: viaja en
  `ctx.onText` hasta el `Agent`, que se lo pasa al provider (`ProviderRunContext.onText`).
- **Un `Agent`** corre con TODAS sus salidas llevando a un paso `result` cuyo input es `output`:
  el modelo entrega la respuesta en `submit_<salida>.result`. Sin reportes, `onError` ni
  `onInterrupt` — el agente de una capacidad no publica nada.
- **Los pasos las ven en `ctx.capabilities`** (`CapabilityInvoker`: `has`, `invoke`). Lo pone el
  `Engine` en el contexto de cada pipeline, y `invoke` se lo pasa también al paso que la cumple.
- **Nada de I/O acá**: el cliente de Anthropic que antes clasificaba los `whenText` desde el
  core se fue. Ahora es un agente YAML (`text-classifier` en runner-v2).

## Ejecuciones — `engine/`

Con `EngineOptions.executions`, cada corrida de una pipeline CON agentes sobre una task (la
`executionKey` del evento; default, su `scope`) es una `Execution`. Eso le da al engine el control
que antes tenía la cola de cada app: una task nunca corre dos a la vez y hay un tope global de
ejecuciones en paralelo. Un evento para una task con una ejecución en curso sigue este orden:

1. **Se le ofrece al paso activo de la ejecución** (`Execution.inject` → `Runnable.accepts`). Un
   `Agent` acepta lo que pasa alguno de sus `injects` (`{ on, when }`, un `EventFilter`); lo lee
   en su próxima vuelta por `ProviderRunContext.inbox`. Si lo acepta, ninguna regla con agentes
   arranca otra corrida sobre la task.
2. **Si no lo acepta** (no hay paso en su loop, o no es un evento suyo), sigue la cascada normal
   y cada regla que matchea decide con su `ifRunning`: `wait` (default, corre después), `skip`, o
   `interrupt` (corre después, y además le avisa al agente que corre que ceda su turno).
3. **Una regla que esperó, al tomar su turno, vuelve a mirar** (con `EngineOptions.revalidate`):
   la app devuelve el evento con los hechos de ahora (el runner: la card como está) y la regla
   vuelve a pasar el filtro de su fuente, su `when`, la guarda del evento (`DomainEvent.guard`,
   la que puso el `emit` que lo publicó) y el `when` de sus pasos — si ninguno correría, tampoco
   ella (`Pipeline.explainStepConditions`) — (no el `whenText`, que cuesta un modelo). Si
   ya no aplica —la ejecución anterior movió la card, le sacó un label— no corre: su ejecución
   cierra `superseded` con el motivo. `undefined` o un error: corre con el evento original. Sin
   `revalidate`, corre con lo que se decidió cuando llegó el evento.

Reglas que no son obvias al leer el código:

- **Cada comportamiento vive en quien lo tiene.** Qué eventos acepta un paso lo declara el paso
  (`AgentDefinitionProps.injects`, porque es él quien lo lee). Lo de UNA ejecución está en
  `Execution`: su paso activo, su inbox, `inject`, `owns(event)` (nació en ella), `run`/`close`
  (queda `done`/`failed` y loguea abre/cierra); lo que le llega, en su `Inbox`. Lo del conjunto
  —una por task, el tope global— es del `ExecutionStore` (turnos en su `ExecutionScheduler`). Qué
  hace una regla si la task está ocupada lo declara la regla (`Pipeline.ifRunning`). El despacho
  sólo ordena: primero la ejecución (`ExecutionCoordinator`), después la cascada
  (`DispatchPlanner`).
- **Los `injects` del agente son TODO el filtro.** Un evento inyectado no pasa por el `when` de
  ninguna regla con agentes: lo que las reglas excluyen (ej. los comentarios que publica el propio
  engine) tiene que estar también en el `when` del `injects`.
- **Las reacciones sin agentes corren igual.** Inyectar sólo reemplaza a las reglas CON agentes de
  esa task; una pipeline sin agentes que matchea el evento (poner un label) corre como siempre.
  Salvo `ifInjected: 'skip'` (`Pipeline.ifInjected`): un intérprete que emite el pedido de un
  agente no corre si la ejecución ya lo recibió (inyectado o despertando su pausa) —
  `resolveRunning` mira el `offer` antes de devolver `direct`, y la traza dice `injected`/`resumed`.
- **Sólo el paso EN SU LOOP con el modelo puede aceptar.** `Agent` marca `enter`/`leave` alrededor
  del provider. Entre pasos, o antes/después de un agente, no hay quién lo lea: el evento sigue
  por las reglas.
- **Puede haber varios pasos activos a la vez** (un grupo `parallel`). Un evento se entrega UNA
  vez a todos los que lo aceptan, y cada uno lee lo suyo (`drain(reader)`): con una sola bandeja,
  el primero que la vaciara se llevaría lo de los demás. Lo que leyó uno no vuelve por las reglas
  aunque otro no lo haya leído. Una interrupción le avisa a cada agente activo, y también al que
  entre a su loop después (un miembro que todavía preparaba su terreno): todos ceden. `active` es el
  primero que entró; `activeSteps`, todos.
- **Nada inyectado se pierde.** Lo que llegó después de la última vuelta del agente queda sin leer
  (`Execution.takeUnread()`, que los consume); al cerrar —o pausar— la ejecución el engine lo vuelve a despachar contra las reglas
  CON agentes (las reacciones ya corrieron la primera vez) y, ya sin nada corriendo, arranca
  normal.
- **Una ejecución se puede pausar entre pasos** (`PauseAction`, como destino de una salida o en
  `do[]`). La `Pipeline` corta ahí y le pasa a la ejecución la `Pause` (qué la despierta: ramas
  `{ on, when, to }` y un `timeout` opcional) y el `Checkpoint` (por dónde sigue: ids, índices y
  `ctx.steps` — serializable, para un store persistente). Pausada, devuelve su lugar y su task.
- **Un evento para una task pausada:** si pasa una rama, la reanuda (`Execution.wake` → el store
  la vuelve a admitir → la pipeline sigue con el `to` de la rama y el resto de `do[]`; el evento
  que la despertó queda en `steps.<pausa>`). Si no, sigue la cascada normal, y si una regla con
  agentes arranca una corrida sobre la task, la pausa queda `superseded` — esa corrida lee el
  estado nuevo. Una pausa no bloquea su task.
- **Una regla puede NO reemplazar la pausa: `ifPaused: 'wait'`.** Espera a que la pausa termine
  (despierte o venza) y corre después — también si llegó mientras la corrida anterior todavía
  corría y le toca justo cuando esa corrida se pausa. Es para reglas que pueden no hacer nada (un
  triage de comentarios): con el default (`supersede`), un `not_actionable` se llevaba puesta la
  espera del CI y nadie seguía desde ahí (subscriptions#1625, la tarjeta nunca pasó a Review).
  Mientras espera NO ocupa la task ni un lugar bajo el tope (`start` los devuelve y espera
  `finished`): si los retuviera, la pausa no podría despertar ni vencer. Si otra regla reemplaza
  la pausa en el medio, corre después de esa. Una pausa sin `timeout` que nunca despierta la deja
  esperando para siempre.
- **Las pausas vencen con `engine.tick()`**, que la app llama cada tanto (el engine no tiene
  reloj): la reanuda por su rama `timeout` con un evento `execution.expired`. Sin `timeout`, una
  pausa espera hasta que llegue una rama o la reemplacen.
- **Despertar es sincrónico y de una sola vez.** `wake` la pasa a `running` en el acto y el store
  ocupa la task en el mismo tick: dos eventos que la despiertan a la vez la reanudan una vez.
  Pasa DESPUÉS de `decide`, pegado a lanzar la corrida (si leer las reglas falla, la pausa sigue
  intacta), y nunca con la task `busy`: una corrida ya en cola sobre la task la va a reemplazar,
  y reanudarla después seguiría desde un checkpoint viejo. `tick` respeta lo mismo.
- **Lo que puede pausar va último, y nunca en un `onError`.** El `Checkpoint` sabe seguir `do[]`,
  no una lista de destinos a medias: una `PauseAction` (o un agente que llega a una por sus
  salidas) que no es el último destino de su lista, o que está en un `onError`, rompe al
  construir la pipeline — lo que viene después se perdería sin error. El `onError` del proyecto
  recién se conoce al correr: ahí falla al pausar.
- **Un evento que llega antes de la pausa no se pierde.** Lo que se le ofrece a una ejecución que
  corre y ningún paso acepta queda recordado (`Execution.inject`); si después se pausa, el engine
  le ofrece esos eventos a la pausa (`takeMissedWake`) y el primero que pasa una rama la
  despierta — un CI que terminó mientras el agente todavía trabajaba. No vuelven a pasar por las
  reglas: ya pasaron cuando llegaron.
- **Lo que puede pausar es una ejecución, tenga agentes o no** (`Pipeline.needsExecution`). Una
  pipeline anidada en otra ejecución (corre por un evento que emitió esa misma ejecución) no
  puede pausar: falla diciendo por qué, en vez de pisar el checkpoint de la que la contiene.
- **Si la pipeline cambió mientras esperaba, no se reanuda.** El `Checkpoint` guarda la forma de
  `do[]` (`shape`); si al reanudar no coincide, la ejecución falla en vez de seguir en otro paso.
- **Un agente también pausa, a mitad de su turno** (`wait_for_event`). Si declara `waits: { on }`
  y corre dentro de una ejecución, recibe esa tool: la llama con qué eventos esperar (sólo de los
  que declara), condiciones y plazo, y su turno termina. `Agent.outcome` lo devuelve como una
  `Pause` más (id = el del agente, ramas `event` y `timeout`) con la conversación del provider
  (`ProviderRunOutput.conversation`) como `state`, que va al `Checkpoint`. Al despertar, la
  pipeline lo retoma a él mismo (`Agent.asResumable`) con `ctx.resume`: sin `onStart`, con la
  conversación (`ProviderRunContext.resume`) y lo que pasó — el evento, o que venció. Como toda
  pausa, un agente que espera va último en su lista de destinos.
- **Un agente retoma su conversación entre ejecuciones** (`conversation:`,
  `agent/ConversationMemory.ts`). Con `ctx.conversations` (`EngineOptions.conversations`, el puerto
  que implementa la app), al correr sin `ctx.resume` abre la conversación del evento
  (`ConversationMemory.open`): qué se retoma y un lugar exclusivo, que suelta al terminar. Si hay
  guardada y la armó el provider elegido, va como `ProviderRunContext.resume` con su `heading` y,
  como mensaje, quién escribe más el prompt de este turno (`conversationTag` deja el id y los
  turnos en la traza). Al terminar con una salida, guarda lo que devuelve
  `Provider.keepConversation` (achicada por el provider: la conversación es opaca); si tira, no se
  cortó o cedió, no guarda. Mientras corre, `accepts(event, executionId)` sólo deja inyectar lo que
  la conversación de ESA ejecución admite (`ConversationLease.admits`). De qué conversación es un
  evento, quién puede retomarla y dónde se guarda es de la app (el runner: por hilo de Slack).
- **Retomar tras un reinicio.** Un paso de `do[]` (o el que se retoma) guarda su progreso con
  `ctx.saveProgress` — un agente, la conversación que el provider le pasa en cada vuelta
  (`saveConversation`) — y lo borra al terminar. `Execution.progress` lo anota en el
  `Checkpoint` del registro mientras corre. Una pausa que despierta (`Execution.resumeBy`) deja su
  checkpoint anotado con la rama (`Checkpoint.branch`) hasta que otro paso guarde el suyo: si el
  proceso muere en la rama (una acción, o el agente antes de su primera vuelta), no se pierde
  (subscriptions#1977: murió en la rama `green` de `wait-ci` y la task quedó varada en Build). Al
  arrancar, el store retoma la que corría con progreso o recién despertada: la deja pausada con un
  vencimiento (un `tick` la corre por `timeout`, o por la rama anotada), con `RESTART_NOTE` + lo
  que recibió sin leer como aviso. Lo que la rama ya hizo puede correr dos veces. El vencimiento
  crece con los intentos y se escalona entre las de un mismo reinicio (`ResumeLimits`): si fue la
  corrida la que tumbó al proceso (memoria), retomarlas todas en el acto lo vuelve a tumbar.
  Topes: 10 intentos seguidos y 24 h desde que guardó (`ExecutionStoreOptions.resume`); pasados,
  cierra `failed/interrupted` como antes. Un agente anidado (destino de una salida) no guarda
  progreso: no hay cómo seguir una lista de destinos a medias.
- **Una corrida que espera turno o lugar sobrevive al reinicio por su evento.** La espera vive en
  memoria (`ExecutionScheduler`); sin más, un deploy perdía sin rastro las que esperaban
  (subscriptions#1762: 5 refiners de una épica en cola, ninguno corrió). Con `start({ event })` —
  el coordinador lo pasa siempre— el store la anota en el repositorio (`queued`/`unqueued`,
  opcionales) mientras espera; al arrancar, las que quedaron salen por `takeOrphaned` UNA vez por
  evento y el `Engine` las re-despacha: el evento vuelve a pasar por las reglas con los hechos de
  ahora, como lo que una interrumpida no leyó.
- **Topes, del más general al más fino** — se suman, ninguno reemplaza a otro:
  1. el turno de la task (`KeyedQueue`: una task nunca corre dos a la vez);
  2. el de su grupo (`ExecutionStoreOptions.groups`: ej. las tasks de un proyecto);
  3. el global (`maxConcurrent` del store): el techo del proceso;
  4. al entrar a su paso, el del agente (`AgentDefinitionProps.maxConcurrent`) y el de su provider
     (`Provider.maxConcurrent`), en `ConcurrencyLimits` (`ctx.limits`, del `Engine`); y
     `Provider.canAccept`: si no puede ahora, el agente suelta el lugar y reintenta — se demora,
     no falla.
  1–3 se piden al abrir la ejecución (en ese orden); 4, recién cuando el paso es un agente — una
  pipeline puede tener varios. Los nombres se piden ordenados: dos pedidos que comparten lugares
  no se esperan en cruz. Un agente fuera de una pipeline (capacidad, sub-agente) no ocupa 4: un
  hijo que esperara el lugar que tiene su padre sería un deadlock.
- **Varios providers por agente** (`AgentDefinitionProps.providers`): candidatos en orden, cada
  uno una `ProviderCandidate` (un `Conditional`: su `when`/`whenText` contra el evento, como un
  paso) con su propia config. `ProviderSelector` usa el primero elegible con lugar bajo los topes
  del agente y del provider (`ConcurrencyLimits.tryAcquire`, sin esperar) y que acepte
  (`canAccept`); si todos están llenos espera a que se libere un lugar que se usó (`released`) o,
  siempre, a que pase el `retryAfterMs` (o el default). Un lugar que tomó sólo para preguntar y el
  provider no aceptó se devuelve con `Lease.withdraw`, que no despierta a nadie: si despertara, dos
  agentes que esperan se despiertan entre sí sin fin (ia-flow#382). La espera deja una línea en la
  traza, no una por vuelta. Con un solo candidato hace cola en él (y devuelve igual con
  `withdraw` si no lo acepta). Un mismo provider puede ir en varios
  candidatos (un modelo por complejidad: `anthropic-api` con `when` y un modelo barato, después
  `anthropic-api` para el resto): se deduplica DESPUÉS del `when`, corre el primero elegible de
  los que lo nombran. `provider` + `providerConfig` es el atajo
  de un candidato. La conversación guardada va marcada con su provider (`AgentConversation`):
  retomarla sigue en ése — la de un provider no la entiende otro. `AgentRunResult.provider` y
  `ia.agent.provider` dicen en cuál corrió.
- **Ocupada no es lo mismo que activa.** `busy(key)` se marca en el mismo tick del `start` (cuenta
  la que espera turno o lugar bajo el tope); `current(key)` es la que ya corre. `skip` mira
  `busy`; inyectar mira el paso activo de `current`.
- **Sin `executions`, nada cambia.** Todo lo que matchea corre en paralelo, como siempre. Lo mismo
  para pipelines sin agentes y eventos sin task (sin scope): no son ejecuciones.
- **Un evento que nació ADENTRO de la ejecución en curso no la espera** (sería esperarse a sí
  misma). Lo sabe por `DomainEvent.executionId`, que pone el `EmitAction` de esa corrida y
  `deriveEvent` hereda. Uno de otra ejecución, aunque sea más profundo, espera su turno — pero
  **desacoplado**: el `dispatch` no lo espera, así la ejecución que lo emitió no retiene su lugar
  bajo el tope esperando a otra task (con tope 1, o dos tasks que se emiten entre sí, sería un
  deadlock). Sus errores van al log, no al que emitió.
- **Un `EmitStep` con `detach` publica sin `executionId` y sin esperar** (`deriveEvent` con
  `detached`): lo que dispara espera su turno en la task como un evento de afuera —aunque sea la
  misma task de la corrida que lo emitió—, así no anida (una pipeline anidada no puede pausar) ni
  se espera a sí misma. Es la forma de un intérprete: `inherit` le pasa el payload entero (con el
  espejo `event.payload` rehecho) y `guard` las filas que el consumidor revalida al tomar turno
  (`DomainEvent.guard`, serializable, que un derivado no hereda). Un error del consumidor va al
  log.
- **`ExecutionRepository` es la costura para persistir.** `Execution` le anota cada transición
  (un `ExecutionRecord` serializable: la `Pause` como `PauseJSON`, el `Checkpoint`) y lo que se le
  entrega, vía `ExecutionJournal`. El repositorio es SÍNCRONO a propósito: el store ocupa la task en
  el mismo tick del `start`. `InMemoryExecutionStore` alcanza para un proceso;
  `@ia-flow/agent-engine-datasource-sqlite` guarda en SQLite. Al construirse, el `ExecutionStore` recupera lo
  que el repositorio dejó vivo: las pausadas vuelven a esperar, las que corrían con progreso
  guardado se retoman (ver arriba), las demás se cierran `failed` (`closeReason: interrupted`) y lo que no leyeron lo re-despacha el `Engine` al construirse
  (`takeOrphaned`). Un proceso por base: turnos y tope viven en memoria.
- **`ifRunning: 'interrupt'` corta al agente, no a la ejecución a lo bruto.** La regla que llega
  (ej. la tarjeta cambió de columna) le deja un aviso en el inbox (`Execution.interrupt` →
  `Inbox.notify`: se lee, pero no es un evento, no se re-despacha) y espera su turno como `wait`.
  El agente lo lee en su próxima vuelta y cede con `yield_turn` (`YieldTool`, que `TurnProtocol`
  sólo ofrece dentro de una ejecución y rechaza si nadie lo interrumpió) contando en qué quedó. Al
  volver, `StepRunner` NO corre sus salidas (su ruta movería la tarjeta y pisaría la del humano) ni
  `Pipeline` el resto de `do[]`: corre el `onInterrupt` de la cascada (paso > pipeline > agente,
  y si nadie lo define, el del proyecto, como `onError`) con `steps.interruption` (`InterruptionReport`: `by`, `event`,
  `reason`, `agent`, `progress`), y la ejecución cierra `superseded` (`interrupted by <regla>`).
  (Lo mismo para un fallo: antes de su `onError`, `StepRunner.fail` deja en `steps.error` un
  `StepError` —`step`, `kind`, `message` con `redactSecrets`, `pipeline`— y lo borra al
  terminar ese `onError` (ni lo que sigue ni un checkpoint lo ven; al reanudar se descarta); el
  flujo implícito del proyecto lo ve anidado en el ctx de la corrida y, re-despachado, lo arma con
  el payload de `agent.<id>.failed`.)
  Si el agente ignora el aviso y elige una salida igual, pasa lo mismo — con su `summary` como
  `progress`. Reglas no obvias:
  - **Sólo un agente EN SU LOOP se interrumpe.** Con una acción corriendo (la ruta que mueve la
    tarjeta) o entre pasos, no hay quién decida parar y cortar dejaría la salida a medias: la
    regla sólo espera. Así el eco de una ruta del mismo agente no lo corta.
  - **El eco de un webhook no trae `executionId`.** Si un agente mueve la tarjeta él mismo, el
    webhook vuelve como evento externo: `EngineOptions.selfOriginated` (ej. `sender` = el bot) lo
    marca como propio y no interrumpe. Mejor todavía: que los agentes no muevan status, que lo
    hagan sus rutas.
  - **Un evento que el agente acepta (`injects`) se inyecta, no interrumpe** — un comentario
    sigue llegando a la conversación aunque su regla diga `interrupt`.
  - **No hay corte duro.** Un provider sin loop (sin `inbox`) nunca lee el aviso: termina solo y
    recién ahí se aplica todo lo anterior. El agente se entera en su próxima vuelta, no antes.
  - **`interruptOn` elige qué eventos interrumpen.** Una pipeline que escucha varios (la de la
    columna Build: un cambio de status, la edición de otro campo, un desbloqueo) interrumpe sólo
    con los que pasan su `interruptOn` (`{ on, when }`); los demás esperan como `wait`. Sin él,
    todos interrumpen (`Pipeline.interrupts`).
  - **Una reacción (pipeline sin agentes ni pausas) también interrumpe.** Con `ifRunning:
    interrupt`, si la task tiene una ejecución corriendo y el evento pasa su `interruptOn` (y no es
    `selfOriginated`), le avisa al agente que ceda — y corre en el acto, directo, sin abrir
    ejecución ni esperar turno (`ExecutionCoordinator.reactRunning`). Ej. una persona pone
    `blocked`: la reacción comenta y el agente para, sin una pausa vacía de por medio. Con otro
    `ifRunning`, una reacción corre como siempre y no toca al agente.
  - **El texto es de la app.** `EngineOptions.interruptReason(event, pipeline)` dice qué pasó
    ("la tarjeta pasó a Review"); el aviso al modelo lo arma `interruptNotice`. Una pipeline puede
    traer el suyo (`interruptReason`, plantilla contra el payload) y cada filtro de `interruptOn`
    también (`reason`): gana el del filtro que matcheó, después el de la pipeline, y si no hay (o
    sale vacío) el del engine (`Pipeline.interruptReasonFor`). Así una pipeline que interrumpe por
    `issue.labeled` no hereda una plantilla de `{{from}}`/`{{to}}` que sale vacía.
- **Una pipeline no se encola dos veces en la misma task: la nueva reemplaza a la que esperaba**
  (`ifQueued: 'replace'`, el default de `Pipeline`). La decisión de cada corrida se toma al llegar
  su evento, no al arrancar: sin esto, dos cambios de status seguidos mientras el agente trabaja
  corrían dos veces, la primera con un evento viejo. `ExecutionStore.start` marca reemplazada la
  corrida de la misma pipeline que todavía esperaba turno: cuando le toca, cede sin arrancar y
  `start` devuelve `undefined`; la nueva queda al final de la cola. La que ya corre (o está
  pausada) nunca se reemplaza — para eso están `ifRunning: 'interrupt'` e `ifPaused`. Sólo la
  MISMA pipeline: `review` y `rebuild` encoladas corren las dos.
  - **Una lista de reglas (`IfQueuedRule`: `{ on, when, mode }`) decide por evento**
    (`Pipeline.queueFor`): la primera que pasa da el modo, y cada regla es su propio carril de cola
    (`StartExecution.queue`, `<id>#<índice>`): un `replace` sólo reemplaza y un `merge` sólo suma
    dentro de su carril. Así una pipeline que junta razones mezcla comentarios `keep` con cambios
    de status `replace`. Lo que no pasa ninguna, `replace` en el carril de la pipeline.
  - **`keep` para las reglas donde cada evento cuenta** — típicamente los comentarios que el
    agente no inyecta: con `replace`, el segundo comentario borraría el primero. Ojo también con
    `Redelivery` (y el re-despacho tras un reinicio): lo inyectado sin leer vuelve a pasar por las
    reglas, y con `replace` dos comentarios re-despachados a la misma pipeline se colapsan.
  - **`merge` junta en UNA ejecución lo que espera turno** — para comentarios que llegan seguidos.
    Una corrida de la pipeline que llega mientras otra suya espera turno en la task no se encola:
    `ExecutionStore.start` le suma el evento a la que espera y devuelve `undefined` en el acto.
    Al arrancar, la ejecución los trae en `Execution.merged` (en orden) y el coordinador los deja
    en su inbox con `Execution.deliver` antes de revalidar: el disparador es el primero
    (`ctx.event`) y los demás le llegan como inyectados, a cualquier paso que lea su inbox. Reglas
    no obvias:
    - **Sólo se suma a una que ESPERA.** La que ya corre no recibe nada así (para eso están los
      `injects`); lo que llega después abre una cola nueva.
    - **No se pierde nada.** Mientras la primera espera, cada evento sumado queda anotado en el
      repositorio (`queued`) y un reinicio lo re-despacha; al arrancar pasa a estar entregado y sin
      leer, y lo que nadie lee vuelve por las reglas al cerrar — también si al revalidar ya no
      aplicaba (`superseded`).
    - **Una corrida cancelada (`cancel`) se lleva lo sumado**, como todo lo de la task; una que
      cede por `supersedes`, también (la que la deja sin efecto hace ese trabajo).
    - Sin `event`, `merge` encola como `keep`.
  - **El default del store es `keep`**: `ExecutionStore.start` sin `ifQueued` encola como
    siempre; el que pide `replace` es el coordinador, con el de la pipeline.
- **`supersedes: [ids]`: una pipeline deja sin efecto a OTRAS que piden lo mismo en la task.**
  Mientras una corrida suya espera turno, una corrida de esas pipelines que también espera no
  arranca (`start` devuelve `undefined`), haya llegado antes o después. Es para dos eventos que
  piden el mismo trabajo: el review devolvió la card a Build (`build-reentry`) y el merge de un
  hermano dejó el PR en conflicto (`pr-conflict`), con la task ocupada por el review —
  subscriptions#2042 corrió dos implementers. Reglas no obvias:
  - **Por id o por filtro** (`SupersedeRule`): un string nombra una pipeline; un `{ on, when }` (un
    `EventFilter`) mira el EVENTO de la otra corrida que espera, de la pipeline que sea —también
    la misma: `build` deja sin efecto sólo su propia `reason: pr_conflict`—.
  - **Sólo entre corridas que esperan.** La que ya corre no se toca (ni la que deja sin efecto ni
    la dejada): lo que llega después espera y corre, y el `when` revalidado decide.
  - **Dos que se dejan sin efecto entre sí: gana la que ya esperaba.** Una que ya cede (reemplazada
    por `ifQueued` o dejada sin efecto) no deja sin efecto a nadie.
  - **No depende del board.** La revalidación también podría descartar la otra por su `when`, pero
    lee el board, que puede no reflejar todavía lo que la corrida anterior movió hace un segundo.
- **`maxRuns`: el tope de corridas de una pipeline por task** (`MaxRuns`). Lo cuenta el engine en
  el `ExecutionStore` (`admitRun`), por clave de ejecución y contador (`counter`, default el id de la
  pipeline; dos pipelines con el mismo nombre comparten la cuenta). Pasado `max`, publica
  `pipeline.<id>.exhausted` y corre `onExhausted` (sólo acciones, opcional) en vez de la pipeline.
  Sin `onExhausted`, lo atiende un flujo `on: [pipeline.<id>.exhausted]`: el evento trae la task del
  que la agotó (`deriveEvent`), así que una acción que lee la task del payload sabe dónde actuar. Reglas no
  obvias:
  - **Se cuenta al arrancar, con el turno tomado** (`ExecutionCoordinator`, después de
    `executions.start`): una corrida reemplazada (`ifQueued`), salteada (`ifRunning: skip`) o una
    reanudación de una pausa no cuenta.
  - **Lo humano se declara, no se adivina.** En el evento no hay una señal uniforme de actor
    (`sender`, `author`, `reviewer` según el tipo; los de CI no traen ninguno), así que `counts`
    (`{ on, when }`) dice qué disparos cuentan — ej. `sender` que termina en `[bot]`.
  - **`resetOn` pone la cuenta en cero** con eventos de la task (un comentario, una review humana).
    `Engine.dispatch` lo aplica contra TODAS las pipelines de las fuentes (`plan.candidates`)
    antes de lanzar: un comentario resetea el loop aunque su pipeline no corra por él, y la
    corrida que ese mismo evento dispara ya cuenta desde cero.
  - **`windowMs`**: una cuenta cuya última corrida es más vieja arranca de cero.
  - **Varios topes** (`maxRuns: [...]`, `Pipeline.budgets`; `maxRuns` es el primero): uno por razón,
    cada uno con su contador (repetido no arma). Cuentan los que pasan su `counts`; si alguno está
    agotado corre SU `onExhausted` y no cuenta ninguno (`ExecutionStore.admitRuns`), y
    `pipeline.<id>.exhausted` lleva su `counter`.
  - **`RunCounter` es un puerto síncrono** (`InMemoryRunCounter` por default;
    `SqliteRunCounter` en el datasource, que sobrevive al reinicio). `resetRuns(key)` lo expone el
    store para una app (la acción `reset_runs` del runner, al destrabar una task).
- **Un fallo de infraestructura no es un fallo de la task** (`pipeline/transient.ts`). Un error
  con `transient: true` —él, su `cause` o todas las de un `AggregateError`; lo pone
  `GithubApiError` cuando rehacer es seguro: un límite de tasa, un 5xx o la red en una lectura— no
  corre el `onError` del paso (el `+blocked` del proyecto: un 403 de ráfaga dejaba la card
  trabada); un paso `continueOnError` sigue sin él. `TransientRetries` re-despacha el evento
  (`transientRetries` + 1) SÓLO contra las pipelines que fallaron, en el `tick` que vence su espera
  (60 s × 2ⁿ con tope de 15 min, o el `retryAfterMs` del upstream si es mayor, hasta 65 min), pasando por las reglas como cualquier evento. Reglas
  no obvias:
  - **Sólo se salta el `onError` si hay reintento** (`StepRunner.retryable`): quedan intentos
    (`MAX_TRANSIENT_RETRIES`, 3), la corrida no es una reanudación (`ctx.resumed`: no hay evento que
    re-despachar) y ningún agente terminó en ella (re-correrla lo repetiría: su costo, sus
    comentarios). Si no, el `onError` corre como siempre.
  - **Un grupo es transitorio** si todas sus fallas lo son y ningún miembro votó (`GroupFailure`).
  - **Se reintenta la pipeline que falló, no la que la emitió.** `StepRunner` marca el error que
    difirió (`markDeferred`) y el launcher programa sólo ésos (`needsRetry`), marcándolos
    programados: el `emit` del padre que falla por su hijo ya programado no se programa (re-emitir
    correría también a los hermanos que anduvieron). Sin marca diferida —una reanudación, un
    agente que ya terminó— no hay reintento: corrió el `onError`. Lo que el padre tenía después del `emit`
    no corre: un padre que necesite seguir pone `continueOnError` en el `emit`.
  - Vive en memoria: un reinicio pierde los pendientes. Cada reintento cuenta para `maxRuns`.
- **`ExecutionStore.cancel(key, reason)` corta todo lo de una task desde afuera** (la tomó otro
  engine, una sesión local; o una persona la paró): la pausada cierra `superseded` con `reason` (no
  vence ni despierta), la que corre queda interrumpida como en `ifRunning: interrupt` —también entre
  pasos o en una acción: termina lo que hacía y no sigue `do[]`— y cierra `superseded` con `reason`,
  y las corridas que esperaban turno ceden sin arrancar (`start` devuelve `undefined`). Lo que
  llega después corre como siempre. Lo pide la app: el engine no sabe cuándo una task deja de ser
  suya.
- **Suites de contrato.** Un store o una fuente nueva prueba que sustituye a la de memoria con
  `executionStoreContract` / `pipelineSourceContract` (`@ia-flow/agent-engine/testing`).
- **`EngineOptions.feedback`: lo que pasó con un evento, para quien lo mandó.** `dropped` se llama
  una vez cuando NINGUNA pipeline con agentes lo atiende: todas las que lo iban a correr lo
  descartaron (`ifRunning: skip`) o, después de esperar, cerraron `superseded` al revalidar. No se
  llama si alguna corrió, si se inyectó o reanudó una pausa, ni si una corrida suya cedió ante otra
  (`ifQueued`, `supersedes`: el trabajo lo hace ésa). Lo lleva `FeedbackTracker` por evento (WeakMap);
  sin `feedback` no se crea. Qué es "una persona" y dónde avisarle lo decide la app.
  `injected` avisa que el paso activo lo aceptó; `queued`, que una regla con agentes lo corre
  cuando la task se libere (`wait`/`interrupt`, una vez por evento, también si vuelve por
  `Redelivery`); `started`, que esa corrida tomó su turno y corre (después de revalidar). Todo
  sincrónico desde el despacho, sin intervalos.
- **El formato del mensaje inyectado es de la app** (`formatMessage`): el engine no sabe qué es un
  comentario o una review.

## Telemetría — con `@ia-flow/telemetry`

Los decorators y el logger viven en `@ia-flow/telemetry` (ver su CLAUDE.md); acá sólo se
declara qué deja este paquete en la traza. Todo lo que corre por causa de UN evento cuelga de
UNA traza: `Engine.dispatch` abre el span `event <type>` (raíz, o hijo si lo publicó un paso de
otra pipeline), `Pipeline.execute` abre `pipeline <id>` y `StepRunner.runDue` abre `agent <id>` /
`action <id>` por cada paso — los destinos de una salida cuelgan del agente que la eligió.
Reglas que no son obvias al leer el código:

- **La traza se declara sobre el método, no adentro.** `@traced`/`@tagged` sobre el método; qué
  se registra vive en `engine/tracing.ts` y `pipeline/tracing.ts` (con `scope: SCOPE`). Si algo
  que la traza necesita sólo se conoce adentro del método, se devuelve en su resultado (ej.
  `StepRun`: la salida elegida, o el error que cubrió un `onError`) en vez de tocar el span.
- **Cada clase que loguea tiene su campo `log`** (`readonly log = createLogger('agent-engine.engine')`
  en `Engine`, `DispatchPlanner`, `ExecutionCoordinator`, `RunLauncher` y `Redelivery`; el de
  `agent-engine.pipeline` en `Pipeline` y `StepRunner`). Los `onResult` de los `tracing.ts` loguean con `this.log`, y
  `@traced` lo usa para loguear solo un error que se escapa del método.
- **El scope del evento se hereda, no se repite.** El `inherit` de `dispatchTrace` pasa
  `event.scope` a atributos `ia.<clave>` (`ia.projectId`, `ia.repo`, `ia.issue`, …) que llegan a
  cada span y log de abajo, también en otros paquetes (el provider los recibe sin plumbing).
- **"No pasó nada" también deja traza.** Cada pipeline que escucha el tipo del evento deja un
  span event `pipeline.match` con `ia.pipeline.skip_reason` (`Pipeline.explainMismatch`), y un
  evento que no dispara nada igual abre su span.
- **Un error manejado igual se ve.** Un paso que falla y lo cubre un `onError` queda en ERROR con
  `ia.step.error_handled`; el `onError` corre como hijo con `ia.step.via: onError`.
- **Lo que pasó con un evento frente a una ejecución.** Si el paso activo lo aceptó, el despacho
  deja un span event `execution.inject` (`ia.execution.id`, `ia.agent.id`); si despertó una
  pausa, `execution.resume` (con `ia.pause.branch`). Una pausa que vence abre su propia traza
  `execution.expired`. `pipeline.match` se
  registra al planear, antes de mirar las ejecuciones: para las pipelines que pasan por ellas,
  `ExecutionCoordinator.resolveRunning` deja además un span event `pipeline.if_running` (`starts`, `waits`, `interrupts`, `injected`, `skipped`, `nested`)
  con la `ia.execution.id` con la que chocó (e `ia.agent.id` si se inyectó). `pipeline <id>`
  hereda `ia.execution.id` a toda la corrida y lleva `ia.execution.wait_ms`; el agente deja
  `inbox.delivered` cuando lee lo inyectado. Un inyectado sin leer se re-despacha en una traza
  NUEVA (`inFreshContext`) con un link al `event <type>` que lo inyectó y
  `ia.dispatch.redelivered_from` — no cuelga de la corrida que cerró.
- **Tests con el SDK en memoria** (`devDependencies`): `engine/tests/tracing.test.ts`.

## Antes de tocar código

```bash
bun run --filter @ia-flow/agent-engine typecheck
bun run --filter @ia-flow/agent-engine test
```

Los dos tienen que estar en verde antes de commitear (regla global del repo, ver
`~/.claude/CLAUDE.md` del usuario).
