<!-- GENERADO por scripts/sync-plugin-docs.ts desde packages/agent-engine/definitions/CLAUDE.md. No editar: cambiá la fuente y corré `bun run plugin:sync`. -->

# @ia-flow/agent-engine-definitions

El modelo de definiciones de `@ia-flow/agent-engine` —una fuente, sus agentes y sus pipelines— y
cómo se arman las entidades, venga de donde venga la definición. Los datasources
(`datasources/yaml`, mañana SQLite o Postgres) sólo producen `SourceDocs`; este paquete los valida
(sus schemas), los arma (`SourceBuilder`) y los sirve al engine en vivo (`DefinitionPipelineSource`).

No sabe de proyectos ni de cómo se compone un engine: eso es de la app. Una pipeline filtra por
`scope` (propiedad de la definición, como `on` o `when`); quién la pone es asunto de quien la define
o la monta.

## Qué es este paquete

- **`DefinitionSource`** — lo que implementa un datasource: `read()` (sus `SourceDocs`) y
  `version()` (cambia cuando cambió algo).
- **`DefinitionPipelineSource`** — un `PipelineSource` sobre un `DefinitionSource`: en cada evento
  mira la versión y, si cambió, vuelve a leer y armar. Una versión inválida se loguea y sigue la
  última buena; la primera carga tira.
- **`SourceBuilder`** — documentos → `StaticPipelineSource` (agentes compartidos, pipelines,
  defaults, refs). Cada paso lo arma su `StepFactory`.

## Estructura

```
src/
├── DefinitionSource.ts      el contrato de un datasource + la fuente en vivo
├── SourceBuilder.ts         documentos → StaticPipelineSource
├── schema.ts                la forma de cada definición (zod): source, agent, pipeline, pasos, eventos
├── StepFactory.ts           el contrato de un tipo de paso (keyword + schema + create)
├── StepFactoryRegistry.ts   qué factory arma cada nodo (la primera clave registrada)
├── factories/               una por tipo incluido: agent, action, emit, http, pause, parallel, function
├── Catalogs.ts              lo que una definición nombra y la app registra en código
├── EventCatalog.ts          qué eventos existen y qué campos trae cada uno: valida los `when` al cargar
├── engineEvents.ts          los eventos que publica el engine (agent.*, pipeline.*.exhausted) para el catálogo
├── sourceEvents.ts          el catálogo de una fuente (app + engine + `events/`): el que valida y el que se muestra
├── located.ts               anteponer dónde (archivo, fila…) y ruta a un error
├── conditionRefs.ts         el catálogo de condiciones de una fuente y la pasada que resuelve sus `ref`
└── tests/                   con un datasource en memoria (`tests/memory.ts`)
```

Los pasos que corren (`HttpStep`, `EmitStep`, `ActionStep`) y las plantillas (`render`,
`substituteVars`) son del core.

## Reglas que no son obvias

- **El YAML nunca trae funciones.** Acciones, funciones, tools, schemas de input, mappers de
  `onError` (`input`/`report` a partir del error), providers y system prompts se nombran en el YAML
  y se registran en `YamlCatalogs`.
- **`onInterrupt` no tiene mappers: sus pasos leen `steps.interruption` con plantillas.** Lo que
  corre si interrumpen al agente (`ifRunning: interrupt` de la regla que llega) va en cualquier
  nivel de defaults (`source.yaml`, agente, pipeline, `routes.<agentId>`) como `{ to }`; ej. un
  comentario con `{{steps.interruption.reason}}` y `{{steps.interruption.progress}}`.
- **Un `onError` lee qué falló en `steps.error`**: `{{steps.error.step}}`, `.kind` (`agent`,
  `action`, `group`), `.message` (sin secretos) y `.pipeline`, falle un agente o una acción, en el
  `onError` del paso, de la pipeline o del proyecto; sólo mientras ese `onError` corre. Un paso
  con `id: error` no carga: el id está reservado.
- **Una acción que depende de dónde se usa es un `ActionProvider`** en `catalogs.actions`: una
  función que recibe `{ sourceId, agentId?, options }` (las `options` de la entrada del YAML) y
  arma la acción — un board por fuente, un comentario con el nombre del agente, una shell con
  sus comandos permitidos. Como tool de un agente puede armar varias; como paso, una sola.
- **`allowWrites: true` en un agente** habilita todas sus acciones aunque escriban: listarlas ya
  es la decisión del operador. Sin eso, cada una que escribe lleva `allowWrite: true`.
- **Un paso de agente con `brief`, `briefs`, `when`, `whenText`, `report: null`, `withoutActions` o `exits`**
  es una instancia propia de ese paso (el `brief` se antepone al prompt; `briefs: { <valor>: texto,
  default? }` + `briefKey: <campo>` elige el brief al correr por el valor de ese campo del evento
  —`KeyedBriefs` del core—, va antes del prompt y se interpola con él; sin uno de los dos, o junto a
  `brief`, no carga; `report: null` le saca el
  reporte; `withoutActions` le saca esas tools, y nombrar una que no tiene no carga). Sin ellos,
  el agente es uno por fuente, compartido.
- **`exits` de un paso de agente es una lista blanca** (`SourceBuilder.offeredExits`):
  `exits: { <salida>: {} | { description?, report? } }` — en ese paso el agente ofrece sólo esas
  (más `failed`/`interrupted`, que publica el engine), en el orden en que el agente las declara, con
  el texto o el reporte del paso encima. El destino va en `outcomes`. Una salida que el agente no
  declara, o un `exits` vacío, no carga; `outcomes` sobre una salida que el paso no ofrece tampoco.
  **`optional: true` en una salida del agente** hace que sólo la ofrezca un paso que la nombra: sin
  `exits` en el paso, el agente ofrece todas menos las optional (y si todas lo son, no carga). Una
  pipeline que todavía le pone `routes.<agente>.routes.<salida>: null` a una optional no carga: la
  salida ya no está.
- **`systemPrompts` de la fuente** van antes de los de cada agente: el prefijo compartido.
- **El proyecto (`source.yaml`/`project.yaml`) define `onError` y `onInterrupt`, no `report`**
  (core v3, P5): atienden lo que nadie de la pipeline atiende. Un `report` del proyecto no carga:
  el reporte de cierre es del agente o de la pipeline.
- **Las salidas de un agente van en `exits`** (core v3, P4): `exits.<salida>: { description, input,
  default, report, optional }` — `description` es lo que el modelo lee para elegirla, `input` los campos
  propios que entrega (en la raíz de `submit_<salida>`; viajan en el payload de
  `agent.<id>.<salida>`), `default` lo que corre si la pipeline no la reclama (pasos, o `end`) y
  `report` su reporte de cierre. Una salida sin `default` es vocabulario: la pipeline la reclama en
  `outcomes`. `SourceBuilder.agentExits` las compila a las rutas base del core (`description` →
  `when`, `default` → `to`). **`routes` sigue cargando igual, con un aviso** de deprecación; con las
  dos a la vez no carga. En la pipeline, `routes.<agente>.routes.<salida>` que sólo cambia el `to`
  avisa que en v3 es `outcomes`, y `null` avisa que en v3 no existe (sigue eliminando la salida).
- **`outcomes` de una pipeline es azúcar de `routes.<agente>.routes.<salida>.to`** (core v3, P2):
  `outcomes: { <agente>.<salida> | <salida>: pasos | end }`. `<salida>` a secas sólo si un único
  paso del `do` (contando los miembros de un grupo) la declara; una ambigua, una que nadie declara o
  un paso que no está no cargan y dicen qué hay. Se compila al override de siempre (`SourceBuilder.
  outcomes`): misma ejecución, mismo grafo, origen `step`. La misma salida en `routes` y `outcomes`
  no carga. Un agente sin salidas tiene `done`.
- **`agents:` de un agente son sus subagentes** (`SubagentNode`): cada entrada es una tool con ese
  nombre (la regex de una tool) sobre otro agente de la fuente (`ref`). Del `ref` salen el prompt y
  las salidas (`brief`, `exits`, como un paso); lo que puede hacer sale del PADRE: sus actions
  (menos `withoutActions`, que nombra actions del padre) y sus MCP, cada uno en su variante de
  lectura (`catalogs.readOnlyMcp`; uno sin variante no llega y se loguea), menos `mcp: { <id>: false }`
  (ids del padre; sólo quita). Lo del `ref` (sus actions, sus MCP) no llega nunca. La tool la arma la
  app (`catalogs.subagents`, que recibe el agente ajustado, los providers y las actions del padre, y
  los MCP de lectura) y decide cuáles de esas actions hereda; sin ella no carga. Al cargar: el `ref`
  existe, no es uno mismo ni declara `agents:` (profundidad 1), no hay dos entradas al mismo agente,
  y el nombre no pisa una action. `from: claude` todavía no (fase 2). **`allowWrite: [ids]`** (opt-in):
  sólo `fs_write` y `fs_edit` que el padre tenga (`bash_run` no carga: necesita un sandbox) (`SubagentRequest.writes`, sus mismas
  instancias); en un padre conversacional (`conversational.ts`: lo usa una pipeline con `on: slack.*`
  en cualquier paso, o `capabilities`) no carga.
- **MCP por id** salen de `catalogs.mcpServers`; un id que no está se omite con un aviso (un
  servidor que no respondió al arrancar) y el agente corre sin él.
- **Un tipo de paso nuevo es una `StepFactory`** en `catalogs.steps`: no se toca el loader.
- **Los campos de un `when` se validan al cargar contra el catálogo de eventos** (`catalogs.events`,
  un `EventCatalog`: por tipo, sus campos como rutas punteadas con tipo). Un `field` o `valueFrom`
  que ningún evento del `on` trae (`item.lables`) no carga —o avisa, con
  `catalogs.unknownWhenField: warn`— y el error sugiere el parecido. Se valida el `when` de la
  pipeline y de cada paso de su `do` (también anidados: destinos, `onError`, `onExhausted`) contra
  el `on` de la pipeline; los filtros con `on` propio (`interruptOn`, `maxRuns.counts`/`resetOn`,
  los `injects` de un agente) contra el suyo. Pasa lo que cuelga de un `object` o `list` declarado
  (`task.pr.number`, `builtDependents.0`), `event.payload.*` (el payload se ve a sí mismo),
  `steps.*` e `input.*` (no son del payload) e `item.*` dentro de un `forEach`. Un tipo que el
  catálogo no conoce no se juzga (un evento que nadie declaró no puede romper una carga), y un
  tipo `open` acepta cualquier campo (un webhook crudo). NO se valida el `when` de un agente ni el
  de sus `providers`: sin `on` propio, no hay contra qué. Sin `catalogs.events`, nada cambia.
- **`emit` como pedido de trabajo** (`EmitStepFactory`): `inherit: true` (payload del padre con
  el propio encima), `detach: true` (publica sin esperar ni `executionId`) y `guard: true | [filas]`
  (`true` = el `when` del paso, ya con sus `ref` resueltos; las filas propias también resuelven
  `ref`). Una guarda que lee `steps.*`, o `guard: true` sin `when`, no carga. `emitDefaults:
  { inherit?, detach?, guard?: true }` en la pipeline los pone en cada `emit` que no los dice, en
  cualquier nivel (`withEmitDefaults`, antes de armar); `guard` sólo a uno con `when`. El
  consumidor revalida la guarda (con los hechos de ahora, `EngineOptions.revalidate`) siempre al
  correr, también con la task libre: la demora puede ser la del agente que lo emitió.
- **Una pipeline sin pasos** (`do` ausente o `[]`) sólo carga con `ifRunning: interrupt` (suelto
  o por su política): una reacción que sólo corta al agente que corre.
- **Un `on` que nadie publica avisa** (`unknownTriggers`, `triggers.ts`): no está en el catálogo
  (app + engine + `events/`), ni lo publica la app por fuera (`Catalogs.publishedOutside`: los
  webhooks crudos), ni lo emite un `emit` de la fuente con el tipo escrito. Un aviso por carga
  (`SourceBuilder.unknownTriggers`, `DefinitionPipelineSource.unknownTriggers`), nunca un error:
  una acción propia puede publicar lo que sea; declararlo en `events/` lo silencia. Sin catálogo
  no se juzga.
- **Los eventos que publica el engine también están** (`engineEvents.ts`, core v3): por cada agente
  de la fuente, `agent.<id>.<salida>` de cada salida que declara (`done` si ninguna; campos
  `pipeline`, `execution`, `agent`, `exit`, `payload` —lo que entregó en `submit_<salida>`—,
  `summary`, `claimed`), `agent.<id>.failed` (`error`, `handledBy`, `origin`) y
  `agent.<id>.interrupted` (`interruption`, `origin`); por cada pipeline con `maxRuns`,
  `pipeline.<id>.exhausted` (`counter`, `max`). Se suman al catálogo de la app, debajo de los
  `events/` de la fuente. Sin catálogo de la app, tampoco se declaran.
- **La fuente declara eventos propios en `events/`** (`EventDoc`: `id`, `fields` por ruta con tipo,
  `open`, `extends` de uno ya conocido): se suman al catálogo de la app para esa fuente. Un
  `extends` a un evento que no existe rompe la carga.
- **`{ ref: <id> }` es dos cosas según dónde va.** Como paso (en un `do` o un `to`) reusa un
  paso declarado ANTES en el `do` de la misma pipeline (ej. como destino de una ruta). Como fila
  de un `when` es una **condición con nombre** de `conditions:` (abajo). Un agente
  (`{ agent: <id> }`) es uno por fuente, compartido.
- **`conditions:`** (en `source.yaml`, o un documento por archivo en `SourceDocs.conditions`):
  condiciones con nombre, `<id>: <nodo>` con `description` y `on` opcionales. `SourceBuilder.build`
  arma el catálogo (`conditionCatalog`: un id repetido entre archivos o un `ref` roto tiran,
  diciendo dónde) y, ANTES de todo lo demás, reemplaza cada `ref` de cada `when`
  (`resolveConditionRefs`): el resto del armado, y quien valide los campos de cada fila, ve
  árboles sin `ref`. Un `when` hereda el `on` del nodo más cercano que lo declara (la pipeline, un
  filtro, una rama de una pausa); una condición con `on` que no lo cubre rompe la carga.
- **`ConditionRowsWithoutRefs`** es el schema de los `when` que la app arma fuera de una fuente (el
  `when` de un proyecto, sus `taskActions`): ahí un `ref` no carga, en vez de fallar al evaluar.
- **Dos momentos de plantilla.** `{{vars.x}}` se sustituye AL CARGAR en cualquier archivo (también
  en un `when`, que no se resuelve al correr); una var que no existe rompe la carga. Las vars salen
  de `source.yaml` sobre `catalogs.sourceVars(sourceId)`. El resto de los `{{...}}` de `http`,
  `emit` y `function.with` se resuelven AL CORRER contra el payload (en la raíz, como un `when`) y
  `steps` — y `item` dentro de un `forEach`. Un valor que es SÓLO `{{x}}` conserva su tipo.
- **Un paso `http` con `connection`** va al host de esa conexión (`catalogs.connections`) con su
  credencial; el path tiene que empezar con `/` y no puede cambiar el host. Cada valor que una
  plantilla inserta en el path va con `encodeURIComponent` (no agrega segmentos ni una query) y un
  `.`/`..` se rechaza: lo que trae un webhook no lleva el token a otro endpoint. Un path que es
  entero una plantilla (`http: '{{path}}'`) no carga: el endpoint lo escribe el YAML. La query va en
  `query:`; un path con `?`/`#` falla.
  Sin `connection`, `http` es una URL cuyo host escribe la definición: las `{{...}}` sólo van después
  de él (una antes no carga), cada valor se inserta con `encodeURIComponent` y el origin se verifica
  al correr — un valor del evento no puede mandar los `headers` a otro host. `graphql` hace el POST y lee `data`
  (con `errors`, falla); `select` es el dot path de lo que queda como output.
- **Una acción con `with` en plantilla** (`{ action: x, with: { n: '{{issue.number}}' } }`) se
  resuelve en cada corrida y la acción la valida como cualquier input (`ActionStep`); un `with`
  fijo sigue siendo `Action.bind`, validado al cargar.
- **Como destino de una salida (`to`), una acción con `with` no acepta input del modelo**: el
  `submit_<salida>` no ofrece nada de ella (`BoundAction.routeInput`). Como reporte de cierre o
  como tool de un agente, lo que el `with` no fija lo completa el modelo (el `summary` de un
  `post_comment` con `with: { target }`). Sin `with`, el destino también es del modelo.
- **Una función de catálogo con `with`** recibe esos valores como input: así es pura y sirve en
  cualquier pipeline. Sin `with`, recibe `(ctx, undefined)`.
- **`firstMatch: true`** en una pipeline: sus pasos son alternativas (ej. un agente por columna o
  repo), corre el primero cuyo `when` pasa. Es lo que permite una pipeline por momento del flujo
  en vez de una por variante.
- **`parallel`** (`ParallelStepFactory`): `{ parallel: [pasos], id, until: { all|any: salida o
  [salidas] }, advisory?: [ids], exits: { passed?: { default?, report? }, failed?: { default?,
  report? } }, report? }`. El `id` es obligatorio. `exits` (core v3) es lo mismo que la forma vieja
  `routes: { passed?: { to, report? }, … }` (`default` → `to`; sin él, termina ahí), sin
  `description` ni `input` (el veredicto lo saca `until`, no un modelo); la pipeline reclama un
  veredicto en `outcomes.<grupo>.<passed|failed>`. **`routes` sigue cargando, con un aviso**; con
  `exits` a la vez no carga. `advisory` nombra miembros consultivos: reportan pero no
  votan ni hacen fallar al grupo. Su `onError`/`onInterrupt` son los de la pipeline o, si no, los del proyecto — el YAML del
  grupo no los declara. Ver "grupo `parallel`" en el CLAUDE.md del core.
- **`choose`** (`ChooseStepFactory`): `{ choose: [pasos], id?, when?, whenText? }`, al menos dos
  alternativas: corre la primera cuyo `when`/`whenText` pasa, y lo que sigue en `do` corre igual
  (`firstMatch: true` sigue valiendo para toda la lista). Las alternativas con `id` se pueden
  reusar por `ref` como cualquier paso del `do`. Ver `ChooseStep` en el CLAUDE.md del core.
- **Una política con nombre** (`policies.<id>` en `source.yaml` o en archivos `policies/*.yaml`,
  `PolicyNode`) junta cómo convive una pipeline con las demás corridas de su task: `exclusive`,
  `ifRunning`, `interruptOn`, `ifPaused`, `ifInjected`, `ifQueued`, `supersedes`, `maxRuns`.
  `ifQueued` acepta reglas `[{ on, when?, mode }]` y `supersedes` filtros `{ on, when }` además de
  ids; sus filas se validan contra su `on`, como `interruptOn`. Una pipeline la nombra en
  `policy: <id>` (o la trae inline, `policy: { … }`) y lo que declara suelto pisa lo de la
  política campo por campo; un id que no existe rompe la carga diciendo cuáles hay. Sin `policy`,
  los campos sueltos valen como siempre. `firstMatch` no es de la política: es forma del `do`.
- **`maxRuns`** en una pipeline: `{ max, counter?, counts?: [{ on, when }], resetOn?: [{ on, when }],
  window?: 24h, onExhausted?: [pasos] }`, o una lista de esos (uno por razón, cada uno con su
  `counter`). Los filtros se arman como `interruptOn`; `onExhausted`, como
  cualquier paso (acciones: un agente no carga). Sin `onExhausted`, el tope lo atiende un flujo
  `on: [pipeline.<id>.exhausted]`, que puede filtrar por los campos de la task que el evento hereda
  (`Catalogs.inheritedFields`). Ver `maxRuns` en el CLAUDE.md del core.
- **`whenText`** (pipeline, paso, agente): un modelo decide si el evento cumple un criterio,
  después del `when`. `whenText: <texto>` o `{ text, systemPrompts }`; cada system prompt
  por id (uno del `source.yaml` con ese `id`, o de `catalogs.systemPrompts`) o inline
  (`{ text }`), resueltos AL CARGAR — un id que no existe rompe la carga. El de un paso de agente
  gana sobre el del agente. Quién decide es la capacidad `whenText` del `Engine` (el
  modelo es el de ese agente, no del criterio); sin nadie que la cumpla, o sin veredicto, lo que
  tiene `whenText` no corre. Con `fields: [rutas]` (`{ text, fields: [review.body, threads.list] }`)
  el clasificador ve sólo esos campos del evento, no el evento entero; en una pipeline o un paso se
  validan contra su `on` como un `when` (en un agente no: no tiene `on`). Al correr, un campo que no
  viene se omite y, si no viene ninguno, no se le pregunta al modelo: sin veredicto.
- **`capabilities:` de la fuente** (`{ whenText: { agent: text-classifier } }`): quién cumple cada
  capacidad del engine, armado como cualquier paso. `DefinitionPipelineSource.capabilities` las
  sirve en vivo; qué fuente las enchufa en el `Engine` lo decide la app.
- **`scope` en una pipeline** filtra por `event.scope` (cada clave, exacta). Es una propiedad más:
  una app que agrupa fuentes (ej. un proyecto) la pone en la definición antes de armarla.
- **Los errores dicen dónde**: `<dónde>: <ruta del campo>: <qué>` (`located`); el `path` de cada
  documento lo pone el datasource (un archivo, una fila).
- **Una pausa sobrevive a una recarga** si la pipeline no cambió de forma: el `Checkpoint` compara
  `shape` y falla en vez de seguir en otro paso.

## Antes de commitear

```bash
bun run --filter @ia-flow/agent-engine-definitions typecheck
bun run --filter @ia-flow/agent-engine-definitions test
```
