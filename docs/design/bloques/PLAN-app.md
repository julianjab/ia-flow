# Plan — la App de configuración sobre bloques v3 (T180)

Fecha: 14 dic 2026. Estado: plan, sin código; espera la aprobación de Julián.
Contexto: [PRD.md](PRD.md), [ADR.md](ADR.md), [PLAN-core-v3.md](PLAN-core-v3.md).
Rama: `feat/app-bloques`, desde `main` a52f79c3f. Inventario contra `origin/feat/web-flows` cba0e4a42 (#409).

## Qué es y qué no

La App es la web de configuración (`apps/web` en modo App, publicada en GitHub Pages) que habla con
un runner por cada instalación de la GitHub App: entrás con GitHub, elegís la instalación y editás sus
**bloques v3**, que son los mismos documentos del YAML del engine. Son agentes con `exits`, flujos con
`outcomes`, políticas, `choose`, `parallel` y esperas, y condiciones en árbol. Así lo decidió Julián en
T91. El lienzo de #409 (`CanvasPipelineInput`) no se sigue.

- **No** es un segundo modelo: no hay tarjetas ni lienzo que se compilen a YAML. Lo que la App guarda
  es un `SourceDocs` (el mismo que produce `YamlDefinitionSource`). Lo valida `SourceBuilder` y lo
  corre el engine sin traducción.
- **No** se mergea #409 ni se resuelven sus 15 conflictos: se porta pieza por pieza sobre `main`.
  #409 se cierra sin mergear cuando esta rama cubra lo que hacía, y sólo con el OK de Julián.
  Hasta ese corte, Pages y el runner 3091 siguen con `feat/web-flows`.
- **No** toca la config de los deploys en YAML (runner dev 3092, claw-agents): esa config sigue
  en YAML, en su repo.

## 1. Dónde vive la config de una instalación

**Recomendación: en el store del runner (SQLite), como `SourceDocs`, detrás del puerto
`DefinitionSource`.** El YAML queda como formato de importación y exportación.

- `packages/agent-engine/datasources/sqlite` suma un `SqliteDefinitionSource`, la segunda
  implementación del puerto que el CLAUDE.md de `definitions` ya anticipa («mañana SQLite»). Tiene una
  tabla `definition_docs (source_id, kind, id, doc_json, rev)` y otra `definition_revs`. `read()`
  devuelve los `SourceDocs` y `version()` devuelve el `rev`. `DefinitionPipelineSource` ya recarga
  en caliente cuando cambia la versión, y una versión inválida deja corriendo la última buena.
- Una instalación es una fuente con `id = app-<installation>` y su `scope`, igual que hoy un proyecto
  (`withScope`, `scope.projectId`). El runner de la App monta una fuente por cada instalación que
  tiene configurada.
- **Sembrar desde una plantilla:** «prender el flujo» en un repo copia la plantilla de fábrica
  (`desarrollo`: 7 pipelines y 3 agentes) en el store de la instalación. Lo hace la misma lectura de
  `YamlDefinitionSource`, sin parser propio. Que la plantilla se **copie** o se **herede** es la
  decisión `t90-herencia`. El plan arranca con copia y pasa a herencia si Julián elige la B.
- **Exportar** (`GET …/export`) devuelve el YAML de la instalación con el layout de carpetas de un
  proyecto. Es lo que muestra «Ver por dentro» (`t86-yaml`) y es la salida a un repo.
- **Por qué no el YAML en un repo de config** (`gitConfigSource`/`publishFlow` de #409): la persona
  de la App no maneja un repo, y un cambio tiene que correr en segundos, no después de un PR y un
  reinicio. Publicar por PR a un repo de config queda como opción posterior (F7, `configRepo.ts` y
  `patchYaml.ts` se portan tal cual), no como fuente de verdad.

## 2. El contrato por instalación

### Schemas en `packages/shared`

- `src/app.ts` (nuevo): `AppInfo`, `AppToken`, `AppInstallation(s)`. Se sacan de
  `shared/src/flows.ts` de #409; los `Card*` no se traen.
- `src/blocks.ts` (nuevo): el sobre del wire. Incluye `BlockKind` (`agent | flow | condition |
  policy | event`), `BlockRef { kind, id }`, `BlockSummary` (el índice con `rev` y los problemas),
  `BlockProblem { ref, path, message, severity }` (el `located` de `definitions`, pero estructurado),
  `SaveBlockRequest { doc, ifRev }` y `SaveBlockResult { rev, problems }`, `DryRunRequest/Result` y
  `ReplayRequest/Result`.
- **El cuerpo de un bloque**: `shared` sólo depende de `zod`, así que no puede importar `AgentDoc` ni
  `PipelineDoc` de `definitions`. Hay dos opciones; las dejo a `architecture-guardian` y a Julián:
  - **A (recomendada):** `shared/blocks.ts` declara la forma que edita la web (`AgentBlock`,
    `FlowBlock`, `ConditionBlock`, `PolicyBlock`), con los pasos como `z.record(unknown)`. El runner
    valida en serio con los schemas estrictos de `definitions` y con el build completo. Un test del
    runner comprueba que todo `AgentBlock` válido pasa por `AgentDoc`, para que no diverjan.
  - **B:** mover `AgentDoc`, `PipelineDoc` y `ExitNode` a `shared` y que `definitions` los importe. Así
    hay una sola fuente, pero `shared` deja de ser «el wire hacia la web» y pasa a ser el modelo del
    engine.

### Endpoints (todos bajo `/api/app/…`; autenticación con `x-github-token`)

| Método y ruta | Qué hace | Fase |
| --- | --- | --- |
| `GET /api/app/info` · `POST /api/app/auth/token` · `GET /api/app/installations` | Datos de la App, el OAuth `code` → token, y las instalaciones del usuario con `can_admin` | F0 |
| `GET …/installations/:i/repos` | Los repos de la instalación, con el flujo prendido o no y desde qué plantilla | F1 |
| `POST …/installations/:i/repos/:owner/:repo/flow` | Prende o apaga el flujo de un repo (siembra desde la plantilla) | F1 |
| `GET …/installations/:i/blocks` | El índice: agentes, flujos, condiciones, políticas y eventos propios, con `rev` y problemas | F1 |
| `GET …/:i/agents/:id` · `GET …/:i/flows/:id` | Un bloque; `?expand=1` suma los flujos implícitos de sus salidas, como en #438 | F1 |
| `PUT …/:i/agents/:id` · `PUT …/:i/flows/:id` · `DELETE …` | Guardar con `ifRev`: valida y, si pasa, sube el `rev` (recarga en caliente) | F3/F4 |
| `POST …/:i/validate` | Valida un borrador sin guardarlo: los problemas de la fuente entera con el cambio aplicado | F3 |
| `GET/PUT/DELETE …/:i/conditions/:id` | Condiciones con nombre (`ref`) | F5 (T179) |
| `GET/PUT/DELETE …/:i/policies/:id` | Políticas con nombre | F5 (T178) |
| `GET …/:i/events/types` · `…/types/:type` · `…/types/:type/samples` | El catálogo de eventos (§3) | F2 |
| `GET …/:i/catalog/actions` | Las acciones con su `input`/`output` en JSON Schema (para «Haz») | F2 |
| `POST …/:i/dry-run` | Un evento (`{type, payload}` o una muestra) contra la fuente, o contra un borrador: qué flujos correrían, por qué no los otros y qué pasos | F4 |
| `POST …/:i/replay` | Replay en seco de los eventos guardados de la instalación (desde una fecha), contra la fuente guardada y el borrador; devuelve el diff de despachos | F6 |
| `GET …/:i/export` | El YAML de la instalación | F3 |
| `GET/POST/DELETE …/:i/hooks…` | Las fuentes de webhooks genéricos (de #409) | F7 |

**Validación al guardar**, en este orden (todo es puro salvo el store):

1. Zod estricto del documento (`AgentDoc`, `PipelineDoc` y, con T178/T179, `PolicyDoc` y la
   condición).
2. Build de la **fuente entera** con el cambio aplicado (`SourceBuilder`, con
   `unknownWhenField: 'error'` y el `EventCatalog` de la instalación, §3). Este paso detecta las
   referencias rotas (`outcomes` a una salida que no existe, un `agent:` que no está, un `ref` a una
   condición borrada), los ciclos (`PipelineGraph`), los `when` sobre campos que el evento no trae y
   los defaults que pausan.
3. Un error en 1 o 2 devuelve `422` con `BlockProblem[]` ubicados (`ref` + `path`), que la web pinta
   en el campo. Un `ifRev` viejo devuelve `409`. Sólo escribe quien tiene `can_admin`; los demás
   reciben `403`. A quien no tiene acceso a la instalación se le responde `404`: es la regla de
   `GithubAppAccess` de #409, y sus tests se portan.
4. Si pasa, se guarda con `rev+1` en una transacción. `DefinitionPipelineSource` ve la versión nueva
   en el siguiente evento.

**Prueba en seco y replay.** `dry-run` reusa `Engine.explain` (lo que ya usan `/api/explain` y el
replay) sobre un engine armado con la fuente del borrador, sin store de ejecuciones. `replay` reusa
`apps/runner-v2/src/replay/replay.ts`, que ya es puro, filtrado por el `scope` de la instalación.
En la web, `dry-run` es el paso «Vista» de T86 y `replay` es «¿qué habría cambiado la semana pasada?»
antes de guardar (`t86-prueba`).

## 3. El catálogo de eventos: uno solo

En `main` el `EventCatalog` (`definitions/src/EventCatalog.ts`) es la fuente de verdad. Lo llenan:

- `taskEventCatalog()` (`runner-v2/src/intake/taskEventCatalog.ts`): los eventos de una task, con
  `TASK_FIELDS` y los campos propios de cada uno (`shared/src/events.ts`);
- `engineEventSchemas()`: `agent.<id>.<salida>`, `agent.<id>.failed`/`interrupted` y
  `pipeline.<id>.exhausted`, según los agentes y pipelines de la fuente;
- los `events/` de la fuente (`EventDoc`, con `extends`).

#409 traía un segundo catálogo (`events/eventTypes.ts`, `rawSchemas.ts`, `inferSchema.ts`,
`schemaVersions.ts`, `SqliteEventSamples`) con tipos propios en `shared/canvas.ts`, incluido otro
`EventSchema`. **No se porta como catálogo.** La unión queda así:

- `GET …/events/types` es una **proyección** del `EventCatalog` que el runner arma para la fuente de
  esa instalación: el mismo objeto que valida los `when`. Ningún evento aparece en la App sin estar en
  el catálogo, y al revés tampoco.
- Lo que la App agrega encima es para mostrar y no valida: `label` y `phrase` en lenguaje llano
  (PRD §3, bloque `event`), el origen (`task`, `engine`, `source`, `hook`) y **las muestras**. Las
  muestras (`SqliteEventSamples`, `inferSchema`) se portan casi tal cual. Guardan los últimos N
  payloads por tipo y sirven para el dry-run y para sugerir valores en «Solo si». Un esquema
  inferido de un tipo `open` (un webhook crudo o un hook) se muestra como «visto», pero no se vuelve
  `fields`. Si la persona quiere validarlo, lo declara como evento propio (un `EventDoc` en el store).
- `shared/src/events.ts` ya está en `main` (#432) y no se reintroduce. Sólo se revisa el delta de
  `child_closed`, que `main` ya trae por `intake/parentEvents.ts`. Los tipos del wire
  (`EventTypeInfo`, `EventSample`, `SchemaField`) van en `shared/src/events.ts` o en `blocks.ts`,
  nunca en un `canvas.ts`.
- `schemaVersions` (versiones del esquema visto) queda fuera hasta F7. Sin hooks genéricos no hace
  falta.

## 4. #409: qué se porta, qué se rehace y qué se descarta

Inventario completo de los 403 archivos: 240 fuera de la web y unos 160 en la web. En la tabla, P =
portar tal cual, PA = portar adaptado, R = rehacer sobre v3 y D = descartar.

### Runner (`apps/runner-v2/src`)

| Pieza | | Nota |
| --- | --- | --- |
| `flows/GithubAppAccess.ts`, `flows/appCredentials.ts` | P | Núcleo de la autenticación: OAuth de usuario, `can_admin` y 404 sin acceso. Se extrae `projectColumns` de `flowCatalog.ts`. Van a una carpeta `app/` (dominio nuevo; lo confirma `architecture-guardian`) |
| `flows/appFlowsApi.ts` | PA | Se quedan `info`, `auth/token`, `installations` y el helper de permisos. El CRUD de `flows` se reescribe como `app/blocksApi.ts` |
| `flows/FlowStore.ts`, `storage/SqliteFlowStore.ts` | R | Se toma el patrón de `scope` por instalación; lo reemplaza `SqliteDefinitionSource` (§1) |
| `storage/SqliteCanvasStore.ts` | D | Se toma sólo el patrón de `rev` para recargar en caliente |
| `flows/canvas/*` (canvasApi, canvasDocs, canvasSource, canvasEvents, canvasInputs, canvasIssues, canvasProblems, compositeActions/Api, conditionsApi, savedConditions, CanvasStore) | D | El lienzo. Las rutas de eventos y acciones de `canvasApi` se reescriben en `app/eventsApi.ts`. `canvas/chains/:origin` va con Limits (F7) |
| `flows/canvas/hookSourcesApi.ts` | PA | No es del lienzo: va a `events/hooks/` en F7 |
| `flows/cards/*`, `flowsApi`, `flowCatalog`, `flowDefinitions`, `flowSeeds`, `validateFlow`, `loadDefinitions`, `syntheticProject`, `runnerDefinitions`, `runnerProjects`, `runnerSignals`, `signals`, `alignItems`, `flowConfig`, `flowFiles`, `exportFlow`, `exportCli`, `flowPublishApi` | D | Modelo de tarjetas con `routes`. La idea de validar compilando con `SourceBuilder` se rehace en `blocksApi.validate` |
| `flows/configRepo.ts`, `flows/patchYaml.ts` | P (F7) | Puros, con tests. Base de «publicar por PR» |
| `flows/publishFlow.ts` | PA (F7) | Recibe la lista de archivos del `export` en vez de un `FlowExport` |
| `config/gitConfigSource.ts` | P (F7, opcional) | Config desde un repo; independiente |
| `flows/devFlow/*`, `storage/SqliteDevFlow.ts`, `shared/devFlow.ts` | R | El interruptor por repo pasa a ser «prender el flujo con una plantilla» (WfRepos, `…/repos/:r/flow`). Julián ya rechazó la pantalla de un solo interruptor (T90) |
| `events/eventTypes.ts`, `rawSchemas.ts` | R | Proyección del `EventCatalog` (§3) |
| `events/inferSchema.ts`, `SqliteEventSamples` (datasource), `intake/dispatch.ts` (`onSample`) | PA | Muestras por tipo e instalación (F2) |
| `events/schemaVersions.ts`, `storage/SqliteSchemaVersions.ts` | D (o F7) | Sólo con hooks genéricos |
| `events/hooks/*`, `storage/SqliteHookSources.ts`, `storage/secretBox.ts`, `shared/hooks.ts` | PA (F7) | Fuentes de webhooks con HMAC, rate limit y secreto cifrado. Hay que pasarlas a varias instalaciones (en #409 la instalación sale de una variable de entorno), y `hooks.key` tiene que persistir en un volumen |
| `intake/actor.ts`, `github/runnerWrites.ts`, `GithubClient.onWrite`, `GithubAppAuth.appSlug` | P (F4) | `actor` y «No es eco» (`t86-eco`), y `{{runner.bot}}` |
| `http/ApiRouter.ts` (`logRejected`) | P | Diff menor |
| `http/server.ts`, `http/serve.ts` (dedupe al engine) | D por ahora | Sin `dedupeKey` en el engine, el dedupe se queda en el server. Va con hooks (F7) |
| `inbox/mountInbox.ts`, `inbox/runnerApi.ts` | R | Un `registerAppRoutes` limpio, montado desde `main.ts`, que sólo arme acceso, store, bloques, eventos y (en F7) hooks |
| `actions/actionCatalog.ts`, `actions/builtin/index.ts` (familias) | PA (F2) | La paleta de «Haz». `CatalogAction` pasa de `canvas.ts` a `shared/blocks.ts` |
| `workspace/agentDir.ts`, `providers.ts` (`canvasAgentProviders`) | F7 | Sólo si un hook dispara agentes sin task |
| `board/*`, `config/boardConfig.ts` (`catalog: dev-flow`) | D | Se iban con dev-flow |

### Engine y paquetes

| Pieza | | Nota |
| --- | --- | --- |
| `packages/rules` (`all`/`any`), `definitions/schema.ts` `ConditionRows` en árbol | — | **No se porta desde #409**: llega con T179 (#445, con `not` y `ref`) |
| `Limits.ts`, `DomainEvent` (`originId`, `lineage`, `dedupeKey`), `SqliteActivityReader.*ForOrigin` | R (F7) | Topes por cadena (profundidad, costo y ciclos). Hacen falta en cuanto haya hooks y cadenas de `agent.*`; hoy `maxEventDepth` cubre lo básico. Es donde más chocaría un cherry-pick: se reimplementa sobre v3. Los topes van en la política (como campo nuevo sobre #444, que no los trae), no en `canvas_settings` |
| `ConcurrencyKey.ts`, `Pipeline.key` | R (F7) | Sólo para flujos sin task (hooks). #444 no la trae: si hace falta, va como campo de la política |
| `NoteStep` (`ignore`, `log`), veredicto `exhausted` en el journal | R (F6) | `ignore`/`log` como bloques. `exhausted` se alinea con `pipeline.<id>.exhausted` de `main` (#441) |
| `HttpStepFactory` `sign`, `Catalogs.signer` | F7 | Va con hooks |
| `github/tools/CommentAction.ts`, `issueRef.ts` | P (F4) | `comment` libre, necesaria para «Haz» sin agente |
| `datasources/sqlite` migraciones de #409 | D | Las de muestras se rehacen en el mismo paquete con su propia migración |
| `shared/canvas.ts`, `shared/flows.ts` | D | Se rescatan `App*` → `app.ts` y `EventTypeInfo`/`EventSample`/`SchemaField`/`CatalogAction` → `events.ts`/`blocks.ts` |
| `shared/inbox.ts` (`duplicate`, `notes`, `origin_id`, `exhausted`) | — | Con el backend que los emita (F6/F7) |
| `plugins/ia-flow-kit/references/engine/*` | — | Se regeneran al final |

### Web (`apps/web`)

| Pieza | | Nota |
| --- | --- | --- |
| `features/app-session/*` (session, store, api, runner, useLoginUrl, LoginGate, RunnerPicker, InstallationList y sus tests) | PA | Igual, importando de `shared/app.ts` |
| `configApp.ts`, `main.ts` (`VITE_CONFIG_APP`), `env.d.ts` (sin `VITE_FLOWS`), `vite.config.ts` (`base`) | P | |
| `router/config.ts` | PA | Se quedan `home`, `callback`, `installation` y el catch-all; se suman las rutas de §5 |
| `views/config/ConfigApp.vue`, `ConfigCallbackView.vue`, `ConfigHomeView.vue` | PA/P | `ConfigApp` sin `CANVAS_ROUTES`, con `.iaf` en toda la App |
| `views/config/ConfigCanvas*`, `ConfigCondition*`, `ConfigComposite*`, `ConfigFlow(s)View`, `ConfigSourcesView` (hasta F7), `ConfigDevFlowView` | D | |
| `features/canvas/*` (~30 componentes) | D | Ideas que se rehacen: `dryRun` (F4) y `OrgLimits`/`LimitsPicker` (F5) |
| `features/flows/*`, `composables/flags.ts`, `views/FlowsView.vue`, `views/FlowView.vue`, `router/index.ts` (`/flujos`) | D | Se rehacen la UX de diff antes de guardar (`FlowDiff`) y `lineDiff.ts` (F3) |
| `features/dev-flow/*` | D | Lo reemplaza WfRepos |
| `features/sources/*` | PA (F7) | Con hooks |
| `ui/Combobox`, `ui/MoreMenu`, `ui/TemplateInput`, `ui/SchemaForm` (+ tests) | P | `SchemaForm` sólo cubre objetos planos: alcanza para el `input` de agentes y acciones |
| `ui/ConditionRows` | PA (F4/F5) | Ya anida `all`/`any`. Se tipa contra el árbol de T179 y se le suman `not` y `ref` |
| `styles/iaf.css`, `DESIGN_SYSTEM.md` | P | Se reescribe el párrafo que habla del lienzo |
| Voseo → tuteo en inbox/assistant/improvements/etc. | — | Fuera de esta rama (otro PR si hace falta) |
| `EventRow`, `eventText`, `runner-health/status`, `advice` (`duplicate`/`exhausted`) | — | Con el backend que los emita |
| `.github/workflows/pages.yml` | PA | Ver F0 y el corte |

**Base de lectura de la web:** `features/config/` de `main` (`ConfigPipelines.vue`,
`ConfigCatalog.vue`, `/api/config`) más **#438**, que suma `exits` por pipeline y flujos implícitos a
`ConfigSummarySchema`. Las vistas de sólo lectura de F1 parten de ahí, no de #409.

## 5. Pantallas, en orden

Son las del lienzo de diseño (T86 y T90). Las decisiones de Julián siguen pendientes en la página de
aprobación; hasta que las tome, cada pantalla se arma con la **recomendada (A)** y con la decisión
señalada en el código, para cambiarla barato.

| # | Pantalla | Qué hace | Bloques v3 detrás | La bloquea |
| --- | --- | --- | --- | --- |
| 0 | Entrar | Login con GitHub, instalaciones y elección del runner | — (armazón de #409) | Ninguna |
| 1 | **WfRepos** | Repos de la instalación; prender el flujo con una plantilla | Siembra de `SourceDocs` (§1) | `t90-herencia` (copia o herencia) |
| 2 | **WfTablero** | Columnas del board, cada una con sus reglas; la persona en ámbar | `flow` (`on`, `when` por `item.status`), `firstMatch` | `t90-vista`, T80 `forma` |
| 3 | **WfPaso** | Un paso de agente: instrucciones, notas del repo, rol cerrado y salidas | `agent` (`prompt`, `exits`), notas del repo (`withRepoPrompts`), `outcomes` | `t90-instrucciones`, `t86-salidas`, T80 `llenar` |
| 4 | **Regla: Main → Cuando → Solo si → Haz** | Armar o editar un flujo | `flow.on`, `when` (árbol), `do`, `outcomes` | `t86-nombre`, `t86-armar`, `t86-eco`, T80 `forma`/`llenar`; el árbol `not`/`ref`, T179 |
| 5 | **Topes** | Cuántas veces y qué pasa si ya está corriendo | `policy` (`maxRuns`, `ifRunning`, `ifQueued`…) | `t86-topes`; las políticas con nombre, T178 (#444) |
| 6 | **Vista / Probar** | Con un evento real o una muestra, qué pasaría | `dry-run`, `replay` | `t86-prueba` |
| 7 | **Guardar / Abrir / Ver por dentro** | Guardar con diff, reabrir y ver el YAML | `PUT` + `ifRev`, `export` | `t86-guardar`, `t86-abrir`, `t86-yaml` |
| 8 | **WfFallas** | «Si algo sale mal» y dónde decide una persona | Flujos sobre `agent.*.failed`/`interrupted` y `pipeline.*.exhausted`; «Esperar a una persona» = `pause`/`waits` | `t90-humano` |
| 9 | Bloque propio y compuesto | «Guardar como bloque», cerrado con «Le falta» | Condiciones y políticas con nombre; ¿flujos como subrutina? | T80 `propio`, `compuesto`. No tiene modelo en v3 todavía (ver preguntas) |
| 10 | Bloques de fábrica de T81 | Con tope, Esperar a…, Elige uno, Revisar en grupo, todos/alguno de los hijos | `maxRuns`, `pause`/`waits`, `choose` (T178), `parallel` con `until` (#436) y derivaciones | T178 para «Elige uno»; los hijos, derivaciones del PRD §6.5 |

## 6. Fases

Cada fase es un PR contra `main` con `bun run check` en verde, desplegable y probable por Julián. Para
probar, hace falta **un runner de la App con esta rama** que no sea el 3091 (queda congelado en
`feat/web-flows` hasta el corte). Propongo un tercer LaunchAgent (puerto 3093, su propia
`IA_FLOW_HOME`, el mismo túnel con otro subdominio). La web se prueba con `bun run dev` en modo App
apuntando a ese runner con `?runner=` (T82), sin tocar Pages. Lo arma la orquestadora o lo armo yo
con su OK.

| Fase | Qué entra | Listo cuando |
| --- | --- | --- |
| **F0 · Armazón** | `shared/app.ts`; `app/` en el runner (`GithubAppAccess`, `appCredentials`, `info`/`token`/`installations`, `registerAppRoutes`); en la web, `configApp`, `app-session`, `ConfigApp`/`Callback`/`Home`, `ui/` (Combobox, MoreMenu, TemplateInput, SchemaForm) e `iaf.css`; `pages.yml` sólo con `workflow_dispatch` | Julián entra con GitHub en la App local contra el runner 3093, ve sus instalaciones (sólo las que administra se pueden editar) y cambia de runner. Tests de acceso (404 y 403) portados |
| **F1 · Leer bloques** | `SqliteDefinitionSource` + montaje por instalación + siembra desde plantilla; `repos`, `blocks`, `agents/:id`, `flows/:id`; WfRepos (prender), WfTablero y WfPaso en **sólo lectura** sobre la base de #438 | Prende el flujo en un repo de prueba, ve el tablero y los pasos igual que el YAML de la plantilla, y un issue de ese repo dispara el flujo en el runner 3093 |
| **F2 · Eventos y acciones** | `events/types*` como proyección del `EventCatalog`, con muestras guardadas por instalación (`SqliteEventSamples`, `inferSchema`, `onSample`); `catalog/actions` | En la App ve los eventos con sus campos y las últimas muestras reales de su repo, y las acciones con su formulario |
| **F3 · Editar agentes** | `PUT/DELETE` de agentes con `ifRev`, `validate`, `export`; WfPaso editable (instrucciones, salidas con `description`/`input`/`default`); diff antes de guardar; «Ver por dentro» | Cambia las instrucciones del reviewer, ve el diff, guarda, y la siguiente corrida usa el texto nuevo sin reiniciar. Una salida borrada que un flujo reclama da error en el campo |
| **F4 · Editar flujos** | `PUT/DELETE` de flujos; pantalla 4 (Cuando, Solo si con el `ConditionRows` actual, Haz con acciones, agentes, `emit`, `parallel` y `outcomes`); `dry-run` (pantalla 6); `actor` y «No es eco»; `comment` libre | Arma desde cero «cuando comentan /revisar en un issue, corre el reviewer», lo prueba con una muestra real y ve qué pasaría antes de guardarlo; después funciona en el repo |
| **F5 · Topes, políticas y condiciones con nombre** | Pantalla 5; `policies` y `conditions` CRUD; `choose` en Haz; `not`/`ref` en `ConditionRows`; «Guardar como condición» | **Depende de T178 y T179 en `main`.** Pone un tope de 3 corridas por issue y reusa la condición «es humano» en dos flujos |
| **F6 · Fallas y replay** | WfFallas (flujos sobre `failed`/`interrupted`/`exhausted`, «Esperar a una persona»); `replay` por instalación antes de guardar; `ignore`/`log` | Decide qué pasa si el implementer falla, y antes de guardar un cambio ve qué habría cambiado en los eventos de la última semana |
| **F7 · Hooks, topes de cadena y corte** | Fuentes de webhooks (`events/hooks`, `secretBox`, `sources`), `dedupeKey`, Limits por origen, «publicar por PR» (opcional). **Corte:** Pages desde `main`, runner de la App con `main`, y cerrar #409 con el OK de Julián | La App hace todo lo que hacía #409 salvo el lienzo, y Pages sirve esta versión |

Estimación gruesa, sin contar esperas: F0 2 días · F1 3 · F2 2 · F3 3 · F4 4–5 · F5 2–3 (después de
T178/T179) · F6 3 · F7 4. Unas cinco semanas. F0–F4 no esperan a nadie.

## 7. Dependencias con T178 y T179

- **T178** (ia-flow-de, **#444** sobre `main`, que reemplaza a #419: `choose` y políticas con
  nombre). Bloquea F5 (Topes con política nombrada, «Elige uno»). La política de #444 **no** trae
  `key` ni `limits` (eran de #409) y `firstMatch` queda en la pipeline. Por eso los topes por cadena y
  la clave de concurrencia siguen siendo trabajo de esta rama (F7, sólo si hay hooks). Antes de
  #444, F4 muestra los topes sueltos de la pipeline (`maxRuns`, `ifRunning`) en sólo lectura.
  Necesito de T178 el schema de `PolicyDoc` y dónde vive (`policies/` en la fuente) para que el store
  lo guarde como un `kind` más. El plan supone que #444 y #443 entran en `main`.
- **T179** (ia-flow-exits-groups-07, **#445** sobre `main`, que porta el engine de #417:
  condiciones con nombre y árbol `all`/`any`/`not`/`ref` en rules, core, definitions, YAML y runner,
  sin el lienzo). Bloquea «Solo si» con grupos y negación, y las condiciones con nombre. Mientras no
  esté, F4 usa las filas planas con `logic` de `main` y el `ConditionRows` portado con los grupos
  apagados. #445 no trae el tipo que cruza a la web (`CardCondition` vivía en el `flows.ts` del
  lienzo): **lo define esta rama** en `shared/blocks.ts` (`ConditionBlock` y la fila en árbol). Para
  eso tomo de #445 el `ConditionRow` de `@ia-flow/rules` y el `kind` `conditions/` de la fuente.
- **#436, #439 y #443** (exits en `parallel`, exits por paso y salidas `optional`) cambian lo que
  muestra WfPaso. Si se mergean antes de F3, WfPaso los incluye; si no, entran después sin cambiar el
  contrato (son campos del documento).
- **#438** (vista de sólo lectura de salidas y flujos implícitos): F1 la usa como base. Conviene que
  esté en `main` antes de F1; si no, F1 se apoya en su rama.

## 8. Riesgos

- **Multi-instalación.** #409 nunca fue multi-instalación de verdad: el lienzo, los hooks y el
  dev-flow leen una sola de una variable de entorno. Este plan hace el store y la API por instalación
  desde F0; el runner monta una fuente por cada una. Hay que confirmar que los webhooks de la App
  traen `installation.id` y que el intake lo pasa al `scope`. Si no, se resuelve en F1.
- **Dos GitHub Apps.** La de la página (`IA_FLOW_APP_*`: OAuth de personas) y la identidad del runner
  (`IA_FLOW_GITHUB_APP_*`: escribir en los repos) se mantienen separadas, como en #409.
- **Contrato duplicado** entre `shared/blocks.ts` y `definitions/schema.ts` (opción A de §2): lo
  cubre el test de paridad. Si diverge seguido, se pasa a la B.
- **Editar en caliente un flujo con ejecuciones pausadas.** `Checkpoint` compara `shape` y falla en
  vez de seguir en otro paso. La App tiene que avisar antes de guardar («hay 2 corridas esperando en
  este flujo») y no sólo dejar que fallen. Entra en F3/F4.
- **Pantallas que el modelo no cubre todavía:** el bloque compuesto (T80 `compuesto`), «todos/alguno
  de los hijos» (derivaciones, PRD §6.5) y los topes por tiempo. Quedan fuera hasta tener modelo.
- **Cadenas y costo.** Un flujo sobre `agent.*` que vuelve a lanzar al agente crea un loop entre
  ejecuciones. Hoy lo frenan `maxRuns` y `maxEventDepth`; los topes por origen (Limits) llegan en F7.
  Hasta entonces, la validación avisa de un flujo que escucha una salida del mismo agente que lanza.
- **`hooks.key`** tiene que persistir en un volumen (F7), o los secretos de las fuentes quedan
  ilegibles.
- **Pages tiene un solo sitio.** Hasta el corte publica `feat/web-flows`; `pages.yml` de esta rama
  sólo corre a mano y no se dispara con un push.

## 9. Preguntas para Julián

1. **¿Dónde vive la config de una instalación?** Recomiendo el store del runner con exportación a
   YAML (§1). La alternativa es un repo de config con PR por cambio.
2. **¿Un runner por organización o uno para todas las instalaciones?** El plan sirve para los dos,
   pero cambia cómo se despliega.
3. **¿Puedo levantar un runner 3093 con esta rama para que pruebes cada fase**, o prefieres probar
   todo en local?
4. **Las decisiones de diseño pendientes** (T80, `t86-*` y `t90-*`): ¿sigo con la recomendada A en
   todas hasta que decidas? La que más pesa es `t90-herencia` (copiar o heredar la plantilla), porque
   cambia el store.
5. **¿El contrato de bloques es A o B** (§2: duplicarlo en `shared` con un test de paridad, o mover
   los schemas del engine a `shared`)?
6. **Bloque compuesto y bloque propio (T80):** en v3 sólo tienen nombre las condiciones y las
   políticas. ¿Un «bloque propio» de pasos es un flujo que se llama desde otro (no existe hoy) o queda
   fuera de esta App?
7. **Dev-flow de #409:** ¿lo reemplaza WfRepos y se descarta, o quieres conservar la pausa global
   («pausar todo») como un interruptor aparte?

## 10. Lo que no quedó claro

- La plantilla `desarrollo` vive en la config local del runner 3091
  (`~/.config/ia-flow/runners/app/projects/desarrollo`), fuera del repo. Para sembrar desde el runner
  tiene que estar en un lugar versionado, sin datos de nadie. Propongo moverla al repo como plantilla
  de fábrica de la App (`apps/runner-v2/templates/desarrollo/`), revisada para que sea genérica.
- No pude leer las decisiones ya tomadas en la página de aprobación (su base no es accesible desde
  esta sesión): el plan las da todas por pendientes.
- T179 (#445) se lleva `packages/rules` con el árbol, así que esta rama no lo porta (§4). #444
  (T178) ya dejó afuera `key` y `limits`.
