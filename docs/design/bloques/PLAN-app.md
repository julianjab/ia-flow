# Plan — la App de configuración sobre bloques v3 (T180)

Fecha: 14 dic 2026. Estado: aprobado por Julián con cambios (14 dic, vía development-09). Backend
en curso; la UI espera el diseño nuevo (T183, aprobación en T184).
Contexto: [PRD.md](PRD.md), [ADR.md](ADR.md), [PLAN-core-v3.md](PLAN-core-v3.md).
Rama del plan: `feat/app-bloques`, desde `main` a52f79c3f.

## Qué es y qué no

La App es la web de configuración (`apps/web` en modo App, publicada en GitHub Pages). Habla con el
runner de cada instalación de la GitHub App: entras con GitHub, eliges la instalación y editas sus
**bloques v3**. Son los mismos documentos del YAML del engine: agentes con `exits`, flujos con
`outcomes`, políticas, `choose`, `parallel` y esperas, y condiciones en árbol (T91).

- **Todo se escribe nuevo.** De #409 (`feat/web-flows`) no se porta nada, ni el login ni `ui/`. La UI
  sale del diseño nuevo de bloques, que hace la sesión de diseño (T183/T184). El backend se escribe
  de cero sobre `main`. #409 se cierra sin mergear cuando esta App cubra lo que hacía, y sólo con el
  OK de Julián. Hasta ese corte, Pages y el runner 3091 siguen con `feat/web-flows`.
- **No es un segundo modelo.** No hay tarjetas ni lienzo que se compilen a YAML. Lo que la App guarda
  es un `SourceDocs`, el mismo que produce `YamlDefinitionSource`. Lo valida `SourceBuilder` y lo
  corre el engine sin traducir nada.
- **No toca la config de los deploys en YAML** (el runner dev 3092 y los de otras organizaciones):
  esa config sigue en YAML, en su repo.

## 1. Dónde vive la config de una instalación

En el store del runner (SQLite), como `SourceDocs`, detrás del puerto `DefinitionSource`. El YAML es
el formato de importación (plantillas) y de exportación.

- `packages/agent-engine/datasources/sqlite` suma un `SqliteDefinitionSource`, la segunda
  implementación del puerto (el CLAUDE.md de `definitions` ya la anticipa: «mañana SQLite»). Guarda
  un documento por fila (`source_id`, `kind`, `id`, `doc` en JSON) y un `rev` por fuente. `read()`
  devuelve los `SourceDocs` y `version()` devuelve el `rev`. `DefinitionPipelineSource` ya recarga en
  caliente cuando cambia la versión, y si la versión nueva es inválida sigue corriendo la última
  buena.
- **Una fuente por ámbito (scope) de una instalación**, no por instalación: una organización puede
  asignar un flujo a un **repo** o a un **proyecto** (un GitHub Project v2), y cada uno puede llevar
  un flujo distinto. El ámbito es `{ kind: repo | project, id }`, con el id que da GitHub (el
  `repository.id` de un repo, el número del Project en la organización). La fuente es
  `id = app-<installation>-<kind>-<id>` y lleva su `scope`, como hoy un proyecto (`withScope`,
  `scope.projectId`). El runner monta una fuente por cada ámbito con el flujo prendido. Un ámbito
  `repo` siembra con un board de issues sobre ese repo; uno `project`, con el board de ese Project
  v2. Las pipelines de la plantilla miran `item.status`, que existe en los dos boards.
- **Cada repo corre un solo flujo** (decisión de Julián, `t187-ambito`): por defecto el del Project
  en el que está; o uno propio, si la persona lo **separa**. Separar arranca con una copia del flujo
  del Project, y «Volver al proyecto» borra la fuente propia del repo. Un evento de un repo resuelve
  **una sola fuente**: la propia del repo si existe, y si no la de su Project. Las fuentes nunca se
  suman.
- **Plantilla de fábrica:** prender el flujo en un ámbito copia la plantilla en su fuente, leída con el mismo `YamlDefinitionSource`. Se versiona en el repo como plantilla
  genérica (`apps/runner-v2/templates/desarrollo/`), revisada a partir de la que hoy sólo está en la
  config local del 3091. Por la decisión recomendada (`t90-herencia` A), se **copia**.
- **El código ejecutable nunca vive en el store**, que es lo que editan las organizaciones. Las
  actions `.ts` de una plantilla (`templates/<plantilla>/actions/`) se cargan al arrancar como un
  scope «plantilla», compartido por todas las fuentes sembradas desde ella. El store guarda sólo la
  referencia por nombre, y validar falla si una fuente nombra una action que su plantilla no trae.
- **Exportar** (`GET …/export`) devuelve el YAML de la instalación con el layout de un proyecto. Es lo
  que muestra «Ver por dentro».

## 2. Runner híbrido

Por defecto, un **runner compartido** atiende a todas las instalaciones. Una organización puede
**apuntar a su propio runner**.

- **El compartido** tiene la App de la página (OAuth de personas: `client_id` y `client_secret`) y la
  identidad de la App para escribir en los repos. Tiene una fuente por instalación (§1) y recibe sus
  webhooks: el `installation.id` del webhook elige la fuente (`scope`).
- **Un runner propio** corre el mismo código con su propia `IA_FLOW_HOME`, y se registra en el
  compartido para una instalación: `PUT /api/app/installations/:i/runner { url }`. Sólo lo puede
  hacer un admin de esa instalación, y el compartido verifica que la URL responda y que diga atender
  esa instalación (`GET <url>/api/app/info`). Desde entonces:
  - `GET /api/app/installations` del compartido devuelve, por cada instalación, `runner: { url, own }`,
    y la web le habla a esa URL para esa instalación;
  - el login sigue pasando por el compartido, que es el único con el `client_secret`. El runner propio
    valida el token de la persona preguntándole a GitHub (`/user/installations`, `can_admin`), sin
    secreto;
  - el compartido deja de correr la fuente de esa instalación. Los webhooks de la App siguen llegando
    al compartido, así que los reenvía firmados al runner propio, o la organización usa su propia
    GitHub App. Esto está abierto (§9).
- Sin un runner propio registrado, todo es del compartido. La primera versión hace sólo el compartido
  (B1–B6). El registro del runner propio es B7.

## 3. El contrato por instalación

### Schemas en `packages/shared` (contrato A: decidido)

- `src/app.ts`: `AppInfo`, `AppToken`, `AppInstallation(s)` (con `runner`).
- `src/blocks.ts`: la forma que edita la web (`AgentBlock`, `FlowBlock`, `ConditionBlock`,
  `PolicyBlock`, `EventBlock`, con los pasos como `z.record(unknown)`) y el sobre del wire:
  `BlockKind`, `BlockRef`, `BlockSummary` (el índice con `rev` y los problemas), `BlockProblem { ref,
  path, message, severity }`, `SaveBlockRequest { doc, ifRev }`, `SaveBlockResult { rev, problems }`,
  `DryRunRequest/Result` y `ReplayRequest/Result`. `ConditionBlock` y la fila en árbol se definen acá,
  sobre el `ConditionRow` de `@ia-flow/rules` que trae #445.
- **Paridad:** `shared` sólo depende de `zod`. La validación estricta la hace el runner con los
  schemas de `definitions`. Un test del runner pasa ejemplos de cada bloque por los dos lados
  (`AgentBlock` y `AgentDoc`, `FlowBlock` y `PipelineDoc`, …) y falla si un documento válido para uno
  no lo es para el otro.

### Endpoints (todos bajo `/api/app/…`; autenticación con `x-github-token`)

Los bloques son de la fuente de un ámbito. En la tabla, `…/:i/<algo>` (bloques, validar, exportar,
eventos, dry-run, replay) se lee `…/installations/:i/scopes/:kind/:id/<algo>`.

| Método y ruta | Qué hace | Fase |
| --- | --- | --- |
| `GET /api/app/info` · `POST /api/app/auth/token` · `GET /api/app/installations` | Datos de la App, el OAuth `code` → token y las instalaciones de la persona con `can_admin` y su `runner` | B3 |
| `GET …/installations/:i/scopes` | Los ámbitos de la instalación: sus repos y sus Projects, con el flujo prendido o no | B2 |
| `POST …/installations/:i/scopes/:kind/:id/flow` | Prende o apaga el flujo de un ámbito (`repo` o `project`): siembra su fuente desde la plantilla. En un repo dentro de un Project con flujo, prenderlo es **separarlo** (copia del flujo del Project) y apagarlo es «Volver al proyecto» | B2 |
| `POST …/installations/:i/pause` | «Pausar todo»: la instalación deja de despachar y lo vuelve a hacer al quitar la pausa (reemplaza el dev-flow de #409) | B2 |
| `GET …/installations/:i/blocks` | El índice: agentes, flujos, condiciones, políticas y eventos propios, con `rev` y problemas | B4 |
| `GET …/:i/<kind>/:id` (`agents`, `flows`, `conditions`, `policies`, `events`) | Un bloque; `?expand=1` suma los flujos implícitos de sus salidas | B4 |
| `PUT …/:i/<kind>/:id` · `DELETE …/:i/<kind>/:id` | Guardar con `ifRev`: valida y, si pasa, sube el `rev` (recarga en caliente) | B4 |
| `POST …/:i/validate` | Valida un borrador sin guardarlo: los problemas de la fuente entera con el cambio aplicado | B4 |
| `GET …/:i/export` | El YAML de la instalación | B4 |
| `GET …/:i/events/types` · `…/types/:type` · `…/types/:type/samples` | El catálogo de eventos (§4) | B5 |
| `GET …/:i/catalog/actions` | Las acciones con su `input`/`output` en JSON Schema | B5 |
| `POST …/:i/dry-run` | Un evento (`{type, payload}` o una muestra) contra la fuente o un borrador: qué flujos correrían, por qué no los otros y qué pasos | B5 |
| `POST …/:i/replay` | Replay en seco de los eventos guardados de la instalación, contra la fuente guardada y el borrador: diff de despachos | B6 |
| `PUT/DELETE …/:i/runner` | Registrar o quitar el runner propio (§2) | B7 |

**Validación al guardar**, en tres pasos (todo es puro salvo el store):

1. Zod estricto del documento (`AgentDoc`, `PipelineDoc`, y el `PolicyDoc` y la condición de #444 y
   #445).
2. Build de la **fuente entera** con el cambio aplicado: `SourceBuilder` con
   `unknownWhenField: 'error'` y el `EventCatalog` de la instalación (§4). Este paso detecta las
   referencias rotas (`outcomes` a una salida que no existe, un `agent:` que no está, un `ref` a una
   condición borrada), los ciclos, los `when` sobre campos que el evento no trae y los defaults que
   pausan.
3. Un `ifRev` viejo devuelve `409`.

Un error en 1 o 2 devuelve `422` con `BlockProblem[]` ubicados (`ref` + `path`). Sólo escribe quien
tiene `can_admin` (`403` si no). A quien no tiene acceso a la instalación se le responde `404`, sin
revelar que existe. Si pasa, se guarda con `rev+1` en una transacción.

**Prueba en seco y replay.** `dry-run` usa `Engine.explain` (lo mismo que ya usan `/api/explain` y el
replay) sobre un engine armado con la fuente del borrador, sin store de ejecuciones. `replay` usa
`apps/runner-v2/src/replay/replay.ts`, que ya es puro, filtrado por el `scope` de la instalación.

## 4. El catálogo de eventos: uno solo

El `EventCatalog` de `main` (`definitions/src/EventCatalog.ts`) es la fuente de verdad. Lo llenan
`taskEventCatalog()` (los eventos de una task), `engineEventSchemas()` (`agent.<id>.<salida>`,
`failed`, `interrupted` y `pipeline.<id>.exhausted`) y los `events/` de la fuente.

- `GET …/events/types` es una **proyección** del `EventCatalog` que el runner arma para la fuente de
  esa instalación: el mismo objeto que valida los `when`. Ningún evento aparece en la App sin estar en
  el catálogo, ni al revés.
- Encima, sin validar nada, la App suma lo que sólo sirve para mostrar: `label` y `phrase` en
  lenguaje llano (PRD §3), el origen (`task`, `engine`, `source`) y **las muestras**. Se guardan los
  últimos N payloads por tipo e instalación, que se usan en el dry-run y para sugerir valores. Si un
  tipo es `open` (un webhook crudo), su forma inferida se muestra como «visto» pero no se convierte
  en `fields`. Para validarlo, la persona lo declara como evento propio (un `EventDoc` en el store).
- Los tipos del wire (`EventTypeInfo`, `EventSample`) van en `shared/src/events.ts`, que ya existe en
  `main`.

## 5. Pantallas, en orden

Son las del lienzo de diseño (T86 y T90), con la opción recomendada en cada decisión. **La UI se
construye con el diseño nuevo de T183, después de su aprobación (T184).** La sesión de diseño
entrega con él las decisiones de la página de aprobación y la definición de «bloque propio» y
«compuesto». Esta tabla sirve para ordenar el backend: qué API necesita cada pantalla.

| # | Pantalla | Bloques v3 y API detrás |
| --- | --- | --- |
| 0 | Entrar: login, instalaciones y runner | B3 |
| 1 | WfRepos: repos y Projects (ámbitos), prender el flujo con la plantilla y «pausar todo» | B2 |
| 2 | WfTablero: columnas y sus reglas | B4 (`flows`, `firstMatch`, `when` por `item.status`) |
| 3 | WfPaso: instrucciones, notas del repo, rol y salidas | B4 (`agents`: `prompt`, `exits`; `outcomes`) |
| 4 | Regla: Cuando → Solo si → Haz | B4 + B5 (`events/types`, `catalog/actions`, condiciones de #445) |
| 5 | Topes | B4 (`policies` de #444, `maxRuns`, `ifRunning`) |
| 6 | Vista / Probar | B5 (`dry-run`) y B6 (`replay`) |
| 7 | Guardar / Abrir / Ver por dentro | B4 (`ifRev`, `validate`, `export`) |
| 8 | WfFallas | B4 (flujos sobre `failed`/`interrupted`/`exhausted`; «Esperar a una persona» = `pause`/`waits`) |
| 9 | Bloque propio y compuesto | Lo define el diseño |
| 10 | Bloques de fábrica de T81 | `maxRuns`, `pause`/`waits`, `choose` (#444), `parallel` con `until`; «todos/alguno de los hijos» espera las derivaciones (PRD §6.5) |

## 6. Fases

Cada fase es una PR chica contra `main`, con `bun run check` en verde y sin merge hasta que Julián lo
pida. Se prueban contra el **runner de prueba 3093**: un LaunchAgent con esta rama y su propia
`IA_FLOW_HOME`, que no toca ni Pages ni el 3091.

| Fase | Qué entra | Listo cuando |
| --- | --- | --- |
| **B0 · Plantilla y runner de prueba** | Plantilla `desarrollo` revisada y genérica en el repo; LaunchAgent del 3093 | El 3093 arranca con la plantilla cargada como proyecto y la valida (`bun run runner`) |
| **B1 · Store** | `SqliteDefinitionSource` (con tests en memoria) en `datasources/sqlite` | Una fuente escrita en SQLite carga igual que la misma en YAML, y un cambio de `rev` recarga |
| **B2 · Fuentes por ámbito** | Montar una fuente por ámbito (`app-<i>-<kind>-<id>`) con su `scope`; el `installation.id` y el repo del webhook eligen una sola fuente (la del repo si se separó, si no la de su Project); sembrar desde la plantilla; `scopes`, `scopes/:kind/:id/flow`, `pause` | Al prender el flujo en un repo de prueba con un `curl`, un issue de ese repo dispara el flujo en el 3093 |
| **B3 · Acceso** | `shared/app.ts`; `info`, `auth/token` e `installations`; `can_admin`, 404 y 403 | Con un token de usuario, el 3093 lista sus instalaciones y rechaza a quien no es admin |
| **B4 · API de bloques** | `shared/blocks.ts` + test de paridad; leer, guardar y borrar los bloques de cada `kind` con la validación en tres pasos; `validate`; `export` | Con un `curl`, se cambia el prompt del reviewer y la siguiente corrida lo usa sin reiniciar; una salida borrada que un flujo reclama devuelve 422 con la ruta |
| **B5 · Eventos, acciones y dry-run** | Proyección del catálogo, muestras por instalación, `catalog/actions`, `dry-run` | Un evento guardado, contra un borrador, dice qué flujo correría y por qué los otros no |
| **B6 · Replay por instalación** | `replay` sobre los eventos de la instalación | Antes de guardar un cambio se ve qué habría cambiado en la última semana |
| **B7 · Runner propio** | Registro del runner de una organización (§2), con el token validado contra GitHub | Una instalación apunta al 3093 desde el compartido, y la web le habla al 3093 |
| **U · UI** (después de T184) | Las pantallas de §5 con el diseño nuevo, en el orden que fije la entrega de diseño | Las define el plan de UI que sale con la entrega |
| **Corte** | Pages desde `main`, el runner de la App con `main` y cerrar #409 con el OK de Julián | La App hace todo lo que hacía #409 salvo el lienzo |

Backend B0–B6: unas tres semanas. B7: unos 3 días. La UI se estima con el diseño en la mano.

## 7. Dependencias

- **#444** (T178: `choose` y políticas con nombre, sin `key` ni `limits`; `firstMatch` queda en la
  pipeline) y **#443** (exits por paso, salidas `optional`): el plan supone que entran a `main`. B4
  guarda las políticas como un `kind` más en cuanto #444 esté.
- **#445** (T179: condiciones con nombre y árbol `all`/`any`/`not`/`ref`). El tipo que cruza a la web
  lo define esta rama en `shared/blocks.ts`. B4 guarda las condiciones como `kind` en cuanto #445 esté.
- **T183/T184** (diseño): bloquean toda la UI. Si el backend depende de una decisión de diseño, se
  para y se pregunta.
- Los topes por cadena (`limits`) y la clave de concurrencia (`key`) no están en #444. Sólo hacen falta
  con webhooks genéricos, y quedan fuera de este plan hasta que el diseño los pida.

## 8. Riesgos

- **Multi-instalación en un runner.** Hoy el runner monta fuentes por proyecto desde el YAML. B2
  agrega fuentes que aparecen y desaparecen en caliente (prender o apagar en un ámbito) y tiene que
  confirmar que el intake lleva el `installation.id` y el ámbito hasta el `scope`.
- **Editar en caliente un flujo con ejecuciones pausadas.** `Checkpoint` compara la forma y falla en
  vez de seguir en otro paso. La API devuelve en `validate` cuántas corridas esperan en ese flujo,
  para que la UI avise antes de guardar.
- **Contrato duplicado** entre `shared/blocks.ts` y `definitions/schema.ts`: lo cubre el test de
  paridad.
- **Cadenas entre ejecuciones.** Un flujo sobre `agent.*` que vuelve a lanzar al mismo agente arma un
  loop. Lo frenan `maxRuns` y `maxEventDepth`; además, `validate` avisa.
- **Runner propio y webhooks**: ver §2 y la pregunta de §9.
- **Projects v2 de una cuenta personal.** GitHub no emite `projects_v2_item` para un Project de
  usuario (sí para uno de organización): un ámbito `project` de una cuenta personal no recibe
  cambios de columna por webhook. Lo confirmó la prueba de B2c (#452). El diseño (T187/T183) decide
  si la App ofrece Projects personales; el intake del runner tiene que escuchar
  `github.projects_v2_item`.
- **El Status nativo del issue** (decisión de Julián, T198 → T72): en vez de Projects v2, un board
  que lee el `status` del issue («repository boards», **public preview** desde el 23 nov 2026; anda
  en un repo sin Project). Lo que ya se probó (pulse-term, `docs/flow.md`, 1 dic):
  - webhook `issues`, acción **`status_changed`**, con `status` `{category, id, name}` y
    `changes.status.from`; le llega a la GitHub App instalada en una **cuenta personal**;
  - se escribe con REST `PATCH repos/<r>/issues/<n>` y `status=<nombre>` (sin preview), o con
    GraphQL `setIssueStatus`; los ids, en `repository.planningStatuses`;
  - los nombres que se vieron: Backlog, Todo, In progress, In review, Done, Not planned, Duplicate.

  Encaja como un **board kind nuevo** (`issue-status`) para el ámbito `repo`, en cuentas personales
  y en organizaciones, y reemplaza a Projects v2 donde GitHub no emite `projects_v2_item`. Abierto:
  si las columnas de la plantilla (Refine, Build, Tests) se mapean a esos Status (¿son fijos o
  configurables por repo?) y qué pasa con los custom fields del issue. Riesgo: es preview y puede
  cambiar.
- **Replay contra una base vieja.** La migración 5 (`definition_docs`/`definition_revs`, B1) cambia
  el esquema de `runner.sqlite`, y `--replay-events` abre la copia en sólo lectura: con código de
  esta pila, la copia de una base de un runner sin B1 (el dev, el 3091) se migra antes de reproducir.
  La base viva no se toca nunca; la copia sale de `sqlite3 <base> ".backup <copia>"`.

## 9. Abierto

- ~~Un repo con flujo propio dentro de un Project con flujo~~ — **decidido** (`t187-ambito`): corre
  uno solo, el propio del repo si lo separó, y si no el de su Project (ver §1).

- **Runner propio y webhooks:** ¿el compartido le reenvía al runner propio los webhooks de esa
  instalación, firmados, o la organización registra su propia GitHub App? Recomiendo reenviar, para
  no pedirle una App a cada organización. Se decide antes de B7.
