# App de configuración sobre bloques v3

- **Diseño aprobado:** https://claude.ai/artifact/5CZXsBdPJ48Bo3u8wtyRJV (versión `1797353104-6fca`).
  Julián lo aprobó en T184 (2026-12-15) con «Aprobado, compuesto A». Decisiones:
  https://claude.ai/artifact/528d4RUAhzLiBNorL7dppj#t183.
- **Mockup sin claude.ai:** [`mockup.html`](mockup.html). Se abre solo en un navegador. Trae 12 pantallas
  numeradas como en el lienzo (la 2 · Tablero se retiró por P2341) y la 6 · Probar es interactiva.
- **Tareas:** diseño T183, con T185, T187 y T227 dentro; aprobación T184; esta entrega T246; la UI
  T247.
- **Cómo leer el mockup:** cada pantalla tiene la App a la izquierda y cuatro paneles a la derecha.
  - «Ver por dentro» es **producto**: el YAML del bloque, plegado (ver «Ver por dentro» abajo).
  - «El motor de hoy», «Supuestos» y «Decidido por Julián» son **notas de diseño**. No se implementan.
  - Las líneas «Falta» o «PR» de esas notas dicen qué no existe hoy en el motor o la API (ver
    «Dependencias del motor»).

## Objetivo

Una App para que alguien técnicamente básico configure el flujo de ia-flow de su organización:
sus reglas (flujos), agentes, condiciones y topes. Se hace con **controles directos** y no con
frases ni YAML (P2322), sobre los bloques v3 que el runner ya expone en `/api/app`.

1. **Sólo configuración** (P2341). La App no muestra el tablero, las tarjetas ni las corridas del
   runner, y no tiene un flujo de decisión propio. Las decisiones se toman en GitHub: el paso
   «Comentar» menciona al owner del issue.
2. **Un flujo por repo y siempre se ve cuál corre** (T187). El repo sigue a su proyecto por defecto.
   «Separar» le da una copia propia y el flujo del proyecto deja de correr en él. «Volver al
   proyecto» lo deshace. No hay mezclas.
3. **Una regla es una página con tres bloques**: Cuándo, Sólo si y Haz. Debajo van los topes,
   probar y guardar.
4. **La ayuda va sólo en ⓘ.** Las etiquetas tienen 1–2 palabras. Hay tres textos libres, decididos
   en A (T185): la pregunta de «IA decide» (una línea), las instrucciones de un paso (cuadro con
   datos como chips) y la descripción de una salida (en ⓘ y al crearla).
5. **Lo que se repite se guarda con nombre** (condiciones, topes y pasos) y se usa cerrado, con
   «Le falta» y «Ver por dentro». Los pasos compuestos se insertan **como copia** (t183-compuesto A).

## Dónde vive

En **`apps/web`**, como un feature nuevo `features/app-config/`, con sus rutas bajo el `AppShell`.
Es la única web del repo y ya trae el login de GitHub, el server elegido y el shell. El supuesto
está en «Preguntas abiertas», 1.

Reglas de `apps/web/CLAUDE.md` que aplican:

- El feature no importa de otro feature.
- El HTTP va sólo en `features/app-config/api.ts`, con `.parse()` de `@ia-flow/shared`.
- `<script setup lang="ts">`, Pinia de composición y CSS con scope y tokens.
- Las vistas sólo componen.
- Un componente de más de ~300 líneas se parte.

## Sistema visual (tokens)

El lienzo se dibujó con los tokens de jabsolutions (oscuro: acento lima y Montserrat). **La
implementación usa los tokens de `apps/web/src/styles/theme.css` (v5)**, que no admite hex ni
fuentes a mano (`DESIGN_SYSTEM.md`). Equivalencias:

| En el mockup (`iaf.css`) | Uso | En `theme.css` |
| --- | --- | --- |
| `--bg`, `--surface`, `--surface-2` | fondo, panel, campo | `--bg`, `--panel`, `--panel-alt` |
| `--line`, `--line-strong` | bordes | `--border`, `--border-hi` |
| `--ink`, `--ink-2`, `--muted` | texto 1.º, 2.º y 3.º | `--fg`, `--fg-dim`, `--fg-mute` |
| `--accent` lima (botón principal, segmento elegido) | acción principal | `--primary` / `--on-primary` |
| `--accent` lima (borde del bloque Cuándo, condición guardada `.sel--ref`, valor propio `.mine`) | «esto es un aviso / una referencia / un cambio propio» | `--info` (borde 1 px o raya izquierda de 3 px) |
| `--warn` ámbar (persona, Comentar @owner, «Falta») | persona / atención | `--warn` (`--yellow-bg` de fondo) |
| `--ok`, `--bad` | pasa / no pasa en Probar | `--green` + `--green-bg`, `--danger` + `--red-bg` |
| JetBrains Mono | YAML, ids, nombres de repo | `--font-mono` (sólo lo copiable) |
| radios 10 y 14 px | control y bloque | `--radius` y `--radius-lg` |

- El **blanco táctil** se respeta: todo lo que se toca mide al menos `--tap-h` (R1). Los `btn--sm`
  del mockup pasan a `--tap-h-sm` sólo en escritorio.
- **Sin caja alta sostenida.** Las etiquetas `.label` y `.ctl__k` del mockup pasan a `.uc-label`.

## Navegación y rutas

`apps/web/src/router/index.ts`, bajo `AppShell`:

| Ruta | Nombre | Vista nueva | Pantalla |
| --- | --- | --- | --- |
| `configurar` | `app-orgs` | `views/AppOrgsView.vue` | 0 · Entrar y runner |
| `configurar/:inst` | `app-scopes` | `views/AppScopesView.vue` | 1 · Ámbito |
| `configurar/:inst/:kind/:scope` | `app-rules` | `views/AppRulesView.vue` | lista de reglas (de 7) |
| `configurar/:inst/:kind/:scope/reglas/:flow` | `app-rule` | `views/AppRuleView.vue` | 4a, 4b, 4c, 5, 6 y 7 (`:flow` = `nueva` para crear) |
| `configurar/:inst/:kind/:scope/reglas/:flow/paso/:step` | `app-step` | `views/AppStepView.vue` | 3 · Paso |
| `configurar/:inst/:kind/:scope/fallas` | `app-failures` | `views/AppFailuresView.vue` | 8 · Si algo sale mal |
| `configurar/:inst/biblioteca` | `app-library` | `views/AppLibraryView.vue` | 9 · Bloques propios |

- `:kind` es `repo` o `project`, como en la API (`/scopes/:kind/:id`).
- **`views/AppShell.vue`:** un destino nuevo, **Configurar**, en el menú lateral (a partir de 768 px)
  y en el sheet «Más» del teléfono. Dentro de una organización, el menú lateral del mockup (Ámbitos,
  Reglas, Agentes · Bloques: Condiciones, Topes, Eventos · Organización: Runner) es la
  subnavegación. Por `DESIGN_SYSTEM.md` va en el sidebar y no en tabs.
- La 10 · Bloques de fábrica no es una ruta: son los tipos de paso del menú «+ Paso» de Haz y sus
  controles.

## Pantallas y archivos

Feature nuevo: `apps/web/src/features/app-config/`. «Nuevo» = archivo que se crea. Tests en
`features/app-config/test/`.

### Comunes

| Archivo (nuevo) | Qué hace |
| --- | --- |
| `features/app-config/api.ts` | Todas las llamadas a `/api/app` (tabla «API»). Usa `apiBase()` y `getSelectedToken()` de `features/servers/selection.ts`, más el token de la persona (`x-github-token`, de `stores/githubSession.ts`). |
| `features/app-config/store.ts` | Pinia: instalación y ámbito elegidos; índice de bloques con su `rev` y `problems`; el **borrador** de la regla abierta (doc + cambios) y el resultado de `validate`. |
| `features/app-config/model/flowDraft.ts` | Puro: pasa del `FlowBlock` (YAML v3) al modelo de la pantalla (avisos, árbol de condiciones, pasos, salidas → pasos, topes) y de vuelta. Es la pieza que más tests lleva. |
| `features/app-config/model/labels.ts` | Nombres cortos de avisos, datos y operadores (la App los pone; el schema no tiene `label`). Ver «Textos exactos». |
| `features/app-config/model/plain.ts` | El diff «en llano» de 7 · Guardar (+ / − / ~ por cambio). |
| `features/app-config/blocks/*.vue` | Los bloques visuales: `BlockCard.vue` (marco con título, ⓘ y ×; variantes `ev`, `grp`, `do`, `person`), `ConditionRow.vue`, `ConditionGroup.vue`, `StepCard.vue`, `ExitRows.vue` (salida → cadena de pasos), `PeekYaml.vue` («Ver por dentro»). |

**Controles que faltan en `ui/`** (`DESIGN_SYSTEM.md` pide pedirlos y no inventarlos, así que quedan
pedidos aquí). Son nuevos en `apps/web/src/ui/` y reutilizables:

| Control | Archivo | Notas |
| --- | --- | --- |
| Combo / select con grupos y búsqueda | `ui/ComboBox.vue` | grupos (Tarea, PR, Agentes, Propios), opción con ⓘ o chip a la derecha, opción deshabilitada con motivo («No encaja»); variante `ref` (fondo `--info`) para lo guardado |
| Interruptor | `ui/ToggleSwitch.vue` | partir de `.live-toggle`; con etiqueta opcional («No», «Sí») |
| Stepper | `ui/NumberStepper.vue` | − valor +, con unidad (min, h) |
| Ayuda ⓘ | `ui/HintIcon.vue` | botón de `--tap-h` con popover; en el teléfono abre un `BottomSheet` |
| Chips de valores | `ui/ValueChips.vue` | sobre `.ff-chips`, con «+» para agregar y × por chip |
| YAML de sólo lectura | `ui/CodeBlock.vue` | mono, scroll horizontal propio, resaltado mínimo |
| Diff | `ui/DiffBlock.vue` | líneas `+` / `−` con `--green-bg` / `--red-bg` |

Se reutilizan: `.seg` / `.seg__btn` (segmentados), `.btn` (`--primary`, `--ghost`, `--danger`),
`.panel`, `.card`, `.uc-label`, `ui/form-fields.css` (`.ff-field`, `.ff-textarea`, `.ff-hint`,
`.ff-error`, `.ff-list-row`), `ui/BottomSheet.vue`, `ui/ConfirmDialog.vue`, `ui/CopyButton.vue`
(«Ver por dentro») y `features/inbox/Disclosure.vue` como referencia del plegable (se copia el
patrón; no se importa entre features).

### 0 · Entrar y runner

- Si no hay sesión, la card «Antes de entrar» lleva el botón **Entrar con GitHub**. Usa el login que
  ya existe: `features/github-login` (device flow) o el OAuth de personas de la App (`GET
  /api/app/info`, `POST /api/app/auth/token`), según «Preguntas abiertas», 2.
- **Tus organizaciones:** sale de `GET /api/app/installations`. Cada fila lleva el logo, el nombre,
  «N repos con el flujo prendido · runner compartido|propio», el chip **Administras** o **Sólo
  lectura** y el botón **Abrir** o **Ver**.
- **Dónde corre <org>:** un segmentado **Compartido (por defecto)** / **El de mi organización**.
  - El campo «Dirección de tu runner» y **Probar conexión** sólo se habilitan con el segundo y con
    `can_admin`.
  - Usa `PUT`/`DELETE /api/app/installations/:i/runner` y `POST …/runner/token`.
- «Instalar en otra organización» lleva a la página de instalación de la GitHub App (link externo).
- Archivos: `views/AppOrgsView.vue`, `features/app-config/orgs/{OrgList,RunnerChoice}.vue`.

### 1 · Ámbito: proyectos y repos

- Arriba: un segmentado **Todos / Proyectos / Repos**, **Buscar** y **+ Flujo**.
- **La lista** sale de `GET …/scopes` y `GET …/repos`:
  - el proyecto, con sus repos colgados (sangría de 40 px);
  - un chip por repo: **Propio** (más el botón **Volver al proyecto**) o **Sigue a <proyecto>** (más
    el botón **Separar**);
  - el interruptor Prendido / Apagado, con **Prender** si está apagado.
- **Prender flujo** (bloque): controles Ámbito (Proyecto/Repo), Cuál, Plantilla y Repos (chips),
  más el botón **Prender** con su ⓘ. Llama a `POST …/scopes/:kind/:id/flow`.
- **Separar <repo>** (bloque): Corre hoy (Sigue a …), Arranca con (Copia de …), Después (Propio),
  más el botón **Separar** con su ⓘ.
- En el encabezado de toda regla, **Corre en**: el repo y el chip Propio o Sigue a. Va en 4a, 4b,
  Paso y en la lista.
- Archivos: `views/AppScopesView.vue`, `features/app-config/scopes/{ScopeTree,EnableFlowBlock,SplitRepoBlock,RunsIn}.vue`.

### Lista de reglas (de 7 · Guardar)

Julián confirmó que no hace falta una pantalla «Reglas del repo» (T227). La lista es la entrada a
las reglas de un ámbito:

- **Cada fila:** el nombre, el aviso en llano y el estado (Activa con interruptor · Borrador ·
  Revisar el orden · Del repo de config).
- Las reglas del repo de config son de sólo lectura y llevan **Ver por dentro** (t86-yaml A).
- Arriba van **+ Regla** y **Si algo sale mal** (enlace a la 8).
- Sale de `GET $S/blocks`: los `flows` con su `rev` y sus `problems`.
- Archivos: `views/AppRulesView.vue`, `features/app-config/rules/RuleList.vue`.

### 4a · Regla: Cuándo

- **Nombre:** campo de texto.
- **Bloque Cuándo** (borde `--info`):
  - el combo **Aviso** con los avisos de `GET $S/events/types`, en grupos Tarea, PR, Agentes
    (`agent.<id>.<salida>`) y Propios (chip «Webhook»);
  - **+ Aviso** suma otro al `on`;
  - **Corre en** (ver 1).
- **Datos del aviso** (card hundida): una fila por dato del aviso, con el valor de la última muestra
  (`GET $S/events/types/:type/samples`) y un combo para elegir la muestra («#142 · hace 3 min»).
- Abajo, los bloques **Sólo si** y **Haz**, vacíos, con **+ Condición** y **+ Paso**.
- Archivos: `features/app-config/rule/{WhenBlock,EventPicker,EventData}.vue`.

### 4b · Regla: Sólo si

- **Encabezado:** un segmentado **Todas / Alguna** (all/any) y el interruptor **No** (not).
- **Fila de condición** (`ConditionRow`): campo (combo con los datos del aviso), comparación (combo:
  es, no es, contiene, no contiene, empieza con, existe, no existe, mayor que, menor que…) y valores
  (chips). Varios valores en «es» = `in`. La × quita la fila.
- **Grupo:** un bloque anidado con su propio Todas/Alguna, No y ×.
- **Guardada:** combo con fondo `--info` (`{ ref: <id> }`). Con el interruptor **No** delante es
  `not: { ref }`.
- «**No es eco**» se pone sola en toda regla nueva. Al quitarla, la App avisa (t86-eco A).
- Botones: **+ Condición**, **+ Grupo** y **+ Guardada**. El combo de guardadas muestra «N reglas»
  y deshabilita las que no encajan con el aviso, con el chip «No encaja» y su motivo en ⓘ.
- **IA decide** (bloque aparte): el interruptor **Sí** y el campo **Pregunta** de una línea, que
  escribe `whenText` (t185-ia A).
- Archivos: `features/app-config/rule/{OnlyIfBlock,AiDecideBlock}.vue`, más `blocks/ConditionRow.vue` y `blocks/ConditionGroup.vue`.

### 4c · Regla: Haz

- **Una pila de pasos numerados** («1 · Acción», «2 · Agente»), cada uno con su ×.
- **Acción:** controles Qué (Comentar, Mover a, Etiquetar, Abrir PR… de `GET $S/catalog/actions`),
  Dónde y Texto. El Texto acepta datos como chips.
- **Agente:** controles Agente y Salidas (chips de las salidas que ofrece este paso), más las
  **Instrucciones**: cuadro con datos como chips, que escribe `brief` (t185-brief A).
- **Salidas → pasos** (`ExitRows`): un chip por salida, → y la cadena de pasos con «+».
  - Una salida sin pasos muestra **Por defecto** con ⓘ y el botón **Cambiar**.
  - **falla** lleva a «Si algo sale mal».
- **Menú «+ Paso»:** Agente, Acción, Avisar (`emit`), Esperar (`pause` por aviso con plazo), A la
  vez (`parallel`), Elige uno (`choose`) y los **pasos guardados** (ver 9). Cada uno con su ⓘ.
- Archivos: `features/app-config/rule/{DoBlock,StepPalette}.vue`, `blocks/StepCard.vue`, `blocks/ExitRows.vue`.

### 3 · Paso: el agente y sus salidas

Abre un paso de agente desde Haz («tienda-web › Construir › Al llegar: implementar»).

- **Agente:** Agente, Modelo y Tiempo (stepper, en min), con el chip **Rol cerrado** y su ⓘ.
- **Instrucciones del paso:** valor propio, con raya `--info` y **Volver a fábrica**.
- **Notas del repo:** cuadro de texto que leen todos los agentes del repo.
- **Salidas:**
  - por salida, un interruptor (si se ofrece en este paso), el nombre, la ⓘ con la descripción para
    el agente y lo que trae, y la cadena de pasos;
  - una salida opcional apagada muestra el chip «Apagada en este paso»;
  - **falla · interrumpido** son del motor y llevan a «Si algo sale mal».
- **+ Salida:** Nombre, Para el agente (obligatorio; es la `description`, t185-salidas A), Trae
  (chips: `input`) y Opcional (interruptor).
- **Aviso al guardar:** una salida nueva cambia el agente en todo el repo. Si ningún flujo la
  reclama y no tiene `default`, no guarda: se muestra el 422 en el campo.
- Escribe en dos bloques: `agents/<id>` (exits) y `flows/<id>` (`exits` del paso, `brief` y
  `outcomes`). Se validan juntos con `POST $S/validate` antes de guardar.
- Archivos: `views/AppStepView.vue`, `features/app-config/step/{AgentControls,ExitsEditor,NewExitForm}.vue`.

### 5 · Topes (política)

- **Topes guardados:** combo con un juego con nombre (`policy: <id>`) y **Guardar como…**. Lo que se
  cambia aquí lleva raya `--info` y pisa sólo ese control.
- **Máximo de corridas** (interruptor Sí):
  - Veces (stepper), Por (Tarea), Cuenta (aviso), Reinicia (aviso + guardada) y Ventana (24 h);
  - Comparte cuenta (`counter`);
  - **Al agotar:** la cadena de pasos (hoy «Comentar @owner»).
- **Si ya corre:**
  - Misma tarea: Espera / Salta / Corta (`ifRunning`);
  - Corta con (avisos de `interruptOn`);
  - En cola: Reemplaza / Mantiene (`ifQueued`);
  - En espera: Reemplaza / Espera (`ifPaused`);
  - Exclusiva (interruptor, `exclusive`).
- Archivos: `features/app-config/rule/{PolicyBlock,MaxRunsBlock,IfRunningBlock}.vue`.

### 6 · Probar: qué pasaría

- Una sola vista, **Con un aviso**. La repetición de la semana pasada salió por P2341.
- **Elige una muestra:** cards con quién y #, el texto y dónde (de `…/samples`). La elegida va con
  borde `--primary`.
- **El resultado:** el veredicto (Corre la regla / No corre: …) con su chip y la lista en orden:
  - ✓ o ✗ por condición, con su motivo;
  - «IA» para `whenText` («se decide al correr; la prueba no le pregunta a la IA»);
  - 1, 2… por paso que haría.
- Llama a `POST $S/dry-run` con `{ sample, draft }`. Los veredictos `ran`, `mismatch` y
  `lost_to_exclusive` (de `appEvents.ts`) se traducen a «Corre», «No corre» y «Corre otra» (ver
  «Textos exactos»).
- Es interactiva en el mockup: tocar una muestra cambia el resultado.
- Archivos: `features/app-config/rule/{TryPanel,SamplePicker,TryResult}.vue`.

### 7 · Guardar y ver por dentro

- **«Guardar <regla>»:** un segmentado **En llano / YAML**.
  - En llano: filas + / − / ~ (`model/plain.ts`).
  - YAML: `ui/DiffBlock.vue`.
- **Problemas:** cada problema que devuelve `validate` o el 422 (`BlockProblem`, `BlockRejection`)
  va **en su campo**, con «Ir al paso». Hay que arreglarlos para activar.
- **Botones:** **Guardar y activar** (`--primary`, deshabilitado si hay problemas) y **Guardar sin
  activar**.
- **Conflicto (409 por `if_rev`):** la card «Si alguien guardó antes que tú» con **Ver los dos** y
  **Abrir la de <persona>**.
- Llama a `PUT $S/flows/:id` con `{ doc, if_rev }`. Al guardar, la regla corre desde el siguiente
  aviso.
- Archivos: `features/app-config/rule/{SaveSheet,PlainDiff,ProblemList,ConflictCard}.vue`.

### 8 · Si algo sale mal

- **Cuando: Cualquier agente.** Tres filas fijas, cada una con su cadena de pasos:
  - **Falla** → Reintentar (stepper) → Comentar @owner;
  - **Interrumpido** → Terminar;
  - **Tope agotado** (combo con el contador) → Comentar @owner.
- **+ Excepción para un agente** agrega lo mismo para un agente concreto.
- **Bloque Comentar** (borde `--warn`), con la ⓘ «La regla termina al comentar…»:
  - Dónde: Issue / PR;
  - **Menciona:** Owner del issue. El owner es **el primer asignado y, si no hay, el autor**
    (decidido por Julián en T227);
  - Mensaje: la plantilla «Pide decisión».
- Puede contestar **cualquier persona con permiso de escritura** en el repo, no sólo el owner. Su
  respuesta llega como un aviso nuevo y la toma otra regla (`issue_comment` con
  `/aprobar`).
- No hay «Esperar persona» ni lista de lo que espera (P2341).
- Escribe flujos con `on: [agent.<id>.failed]`, `agent.<id>.interrupted` y `pipeline.<id>.exhausted`.
- Archivos: `views/AppFailuresView.vue`, `features/app-config/failures/{FailureRows,CommentOwnerBlock}.vue`.

### 9 · Bloques propios y compuestos

- **Guardar como condición** (bloque):
  - Nombre;
  - Vale para (aviso), con ⓘ;
  - Dónde: Toda <org> / <repo>;
  - la condición;
  - **Guardar** y **Cancelar**.
  - Escribe `PUT $S/conditions/:id`. Para los topes, `PUT $S/policies/:id`.
- **Usada en una regla:** cerrada, con su nombre, **Ver por dentro** y ×. Si le falta un valor
  (condición con parámetro), el chip **Le falta: <dato>** con su control.
- **Biblioteca de <org>:** filas con su nombre, tipo, «N reglas» y **Abrir**. «No es eco» va con el
  chip **De fábrica**.
- **Pasos compuestos: A, decidida (T184).** Un juego de pasos guardado con nombre («Pedir
  decisión»: Comentar @owner) se inserta en Haz **como copia editable**. Un cambio en el original
  no llega a las reglas que ya lo usan. No hay «regla que se llama» (la B, descartada).
- Archivos: `views/AppLibraryView.vue`, `features/app-config/library/{SaveAsCondition,LibraryList,SavedStepsPicker}.vue`.

### 10 · Bloques de fábrica

Son tipos de paso del menú «+ Paso», cada uno con sus controles. Cada uno es un `StepCard` con
variante:

| Bloque | Controles | Escribe |
| --- | --- | --- |
| Con tope | Veces, Por (Tarea), Al agotar (Comentar @owner) y los pasos de dentro | `maxRuns` de la regla: un tope por regla, no por paso. Si la regla ya tiene uno, la App avisa. |
| Esperar a… | Aviso, Si (condición), Plazo (stepper, min) y las salidas llega / vence → pasos | `pause` con ramas y `timeout` (va último en su lista) |
| Elige uno | caminos (condición → paso), **Si no** → paso, **+ Camino** | `choose` (mínimo 2 caminos; #444) |
| Revisar en grupo | por agente: Vota / Opina; Pasa si Todos / Alguno; salidas pasa / no pasa → pasos | `parallel` con `until` y `advisory`; salidas `passed`/`failed` (#436) |
| Hijos | Cuántos (Todos / Alguno), Estado (Cerrado); salida listo → pasos | — (hay `issue.child_closed`; «todos / alguno» no existe) |

- Archivo: `features/app-config/blocks/StepCard.vue` (variantes) y `features/app-config/model/factorySteps.ts`.

## «Ver por dentro»

Cada bloque y cada regla tiene **Ver por dentro**: un plegable (cerrado por defecto) con el YAML v3
de ese bloque en `ui/CodeBlock.vue` y un `CopyButton`. Es de sólo lectura. No se edita YAML en la
App. Las del repo de config sólo se leen.

## API (runner-v2, `apps/runner-v2/src/app/`)

Contrato: `packages/shared/src/{blocks,appEvents,appScopes,app}.ts`. Base
`$S = /api/app/installations/:i/scopes/:kind/:id`.

| Uso | Llamada | Contrato |
| --- | --- | --- |
| Organizaciones | `GET /api/app/installations` | `AppInstallations` |
| Runner propio | `PUT`/`DELETE /api/app/installations/:i/runner`, `POST …/runner/token` | `AppRunnerRegistration*` |
| Repos y ámbitos | `GET …/:i/repos`, `GET …/:i/scopes` | `AppRepos`, `AppScope*` |
| Prender / apagar flujo | `POST $S/flow` | `AppFlowRequest` |
| Índice de bloques | `GET $S/blocks` | `BlockSummary[]`, `rev`, `BlockProblem[]` |
| Leer un bloque | `GET $S/:blockKind/:id` (`?expand=1` en un agente) | `BlockRead`, `ImplicitFlow` |
| Guardar | `PUT $S/:blockKind/:id` `{ doc, if_rev }` → 400 · 404 · 409 · 422 | `SaveBlockRequest/Result`, `BlockRejection` |
| Borrar | `DELETE $S/:blockKind/:id?if_rev=N` | — |
| Validar borrador | `POST $S/validate` `{ changes }` | `ValidateRequest/Result` |
| Avisos | `GET $S/events/types`, `…/:type`, `…/:type/samples` | `EventTypeInfo/List`, `EventSample(List)` |
| Acciones | `GET $S/catalog/actions` | `ActionCatalog` |
| Probar | `POST $S/dry-run` `{ event\|sample, draft? }` | `DryRunRequest/Result` |

- `blockKind`: `agents`, `flows`, `events`, `conditions`, `policies` y `source`. **El flujo se llama
  `flows`.** El comentario de `blocksApi.ts` sólo nombra cuatro; vale el schema.
- Leer pide `read`; escribir y validar, `admin` (`AppAccess.authorize`). Con `can_admin: false`, la
  App es de sólo lectura: los controles se deshabilitan y no se muestran los botones de guardar.
- **No se usa** `POST $S/replay` (P2341) ni `POST …/:i/pause`.

## Textos exactos

Español con **tuteo**, como en el mockup (ver «Preguntas abiertas», 3). Los que se repiten:

- **Botones:** Entrar con GitHub · Instalar en otra organización · Abrir · Ver · Probar conexión ·
  + Flujo · Prender · Separar · Volver al proyecto · + Regla · + Aviso · + Condición · + Grupo ·
  + Guardada · + Paso · + Salida · + Excepción para un agente · Guardar como… · Volver a fábrica ·
  Cambiar · Probar · Guardar y activar · Guardar sin activar · Ver los dos · Ver por dentro ·
  Cancelar · Guardar.
- **Etiquetas de control:**
  - regla y ámbito: Nombre · Aviso · Corre en · Ámbito · Cuál · Plantilla · Repos · Corre hoy ·
    Arranca con · Después;
  - pasos: Qué · Dónde · Texto · Agente · Modelo · Tiempo · Salidas · Instrucciones del paso ·
    Notas del repo · Para el agente · Trae · Opcional · Pregunta · Menciona · Mensaje;
  - topes: Veces · Por · Cuenta · Reinicia · Ventana · Comparte cuenta · Al agotar · Misma tarea ·
    Corta con · En cola · En espera · Exclusiva · Vale para.
- **Chips:** Administras · Sólo lectura · Propio · Sigue a <proyecto> · Copia de <proyecto> · Rol
  cerrado · Por defecto · Apagada en este paso · Le falta: <dato> · De fábrica · No encaja ·
  N reglas · Borrador · Activa · Del repo de config · Sin guardar · Conflicto · @owner.
- **Bloques:** Cuándo · Sólo si · Grupo · IA decide · Haz · Salidas · Máximo de corridas · Si ya
  corre · Topes guardados · Prender flujo · Separar <repo> · Comentar · Si algo sale mal.
- **Segmentados:** Todos / Proyectos / Repos · Proyecto / Repo · Todas / Alguna · Compartido (por
  defecto) / El de mi organización · Espera / Salta / Corta · Reemplaza / Mantiene · Reemplaza /
  Espera · Issue / PR · En llano / YAML.
- **Comparaciones** (`model/labels.ts`): eq «es», neq «no es», in «es» (varios), notIn «no es»
  (varios), contains «contiene», notContains «no contiene», matches «empieza con» (cuando el
  patrón es `^…`) o «coincide con», exists «existe», notExists «no existe», gt «mayor que», gte
  «al menos», lt «menor que», lte «como mucho».
- **Probar:** «Corre la regla» · «No corre: <motivo>» · «se decide al correr; la prueba no le
  pregunta a la IA» · «Lo demás no se revisa» · «basta una condición que no se cumple».
- **ⓘ fijas:**
  - Cuándo, datos: «Se usan en Sólo si y en Haz. Valores del último aviso real.»
  - Sólo si: «Las condiciones se revisan antes de hacer nada. Si una no se cumple, la regla no
    corre.»
  - IA decide: «Se le pregunta a la IA después de las demás condiciones. Si no decide, la regla no
    corre.»
  - No es eco: «Puesta sola. Evita que la regla corra con lo que escribe el propio runner. Al
    quitarla, la App avisa.»
  - Salidas: «Al terminar, el agente elige una. Cada fila dice qué pasa en este repo.»
  - Para el agente: «El agente lee esto para elegir la salida. Es obligatorio.»
  - Comentar: «La regla termina al comentar. Puede contestar cualquier persona con permiso de
    escritura en el repo, no sólo el owner. Su respuesta en GitHub (comentar, aprobar el PR, mover
    la tarea) llega como un aviso nuevo y la toma otra regla.»
  - Menciona: «Owner del issue: el primer asignado; si no hay, quien lo abrió.»
  - Separar: «El flujo del proyecto deja de correr en <repo>. «Volver al proyecto» lo deshace y
    descarta los cambios propios.»
  - Exclusiva: «Si corre, las demás reglas de este aviso no corren.»
- El resto de los textos está tal cual en `mockup.html`. Las ⓘ son el atributo `title` de cada
  `.tip`.

## Estados

| Pantalla | Vacío | Cargando | Error |
| --- | --- | --- | --- |
| 0 | «Si no ves tu organización» con **Instalar en otra organización** | `.skeleton` en la lista | sin sesión → «Entrar con GitHub»; 401 → volver a entrar |
| 1 | sin ámbitos: el bloque **Prender flujo** abierto | `.skeleton` | 404 del ámbito → «Este ámbito no tiene flujo» + **Prender** |
| Lista de reglas | «Todavía no hay reglas» + **+ Regla** | `.skeleton` | `.ff-error` con «→ qué hacer» y **Reintentar** |
| 4a–4c | regla nueva: Cuándo sin aviso, Sólo si con «No es eco», Haz vacío | combo de avisos cargando | sin catálogo → el combo deshabilitado con motivo |
| 3 · Paso | agente sin salidas propias: sólo las de la plantilla | — | 422 en la salida |
| 5 · Topes | interruptor apagado | — | — |
| 6 · Probar | sin muestras: «Todavía no llegó un aviso de este tipo» | resultado con `.skeleton` | error del dry-run en la card |
| 7 · Guardar | sin cambios: botones deshabilitados, «Sin cambios» | botón con spinner, deshabilitado | 422 en el campo; 409 → ConflictCard; 400/404 → `.ff-error` |
| 8 · Fallas | filas con «Terminar» por defecto | — | — |
| 9 · Biblioteca | «Todavía no guardaste nada» | `.skeleton` | `.ff-error` |

**Sólo lectura** (`can_admin: false`): todo se ve, los controles van deshabilitados y arriba hay un
chip **Sólo lectura**.

## Responsive

- Hay un solo breakpoint para el chrome: `--bp-shell` (768 px). Abajo de él, la tab bar y el sheet
  «Más». Arriba, el menú lateral.
- **Teléfono:**
  - Los bloques ocupan el ancho y sus controles (`.ctls`) se apilan uno por fila.
  - Los combos abren un `BottomSheet` con búsqueda.
  - La ⓘ abre un sheet.
  - «Ver por dentro» queda plegado y el YAML hace scroll horizontal dentro de su caja.
- **Salidas → pasos** (`.outs`): dos columnas desde 768 px y una abajo, con la cadena debajo de su
  salida.
- **Probar:** las muestras van en fila desde 768 px y apiladas abajo.
- **Guardar:** sheet de pantalla completa en el teléfono y panel lateral en escritorio.
- Sin scroll horizontal de página (R2).

## Accesibilidad

- Todo lo tocable mide al menos `--tap-h`, con foco visible.
- **Combo:**
  - `role="combobox"` + `listbox`, con flechas, Enter y Esc;
  - los grupos llevan `role="group"` y `aria-label`;
  - las opciones deshabilitadas, `aria-disabled` y su motivo.
- **Segmentados:** `role="radiogroup"` con `aria-checked`.
- **Interruptor:** `role="switch"` con `aria-checked` y su etiqueta («No», «Sí» o el nombre de la
  salida).
- **Stepper:** botones con `aria-label` («Menos», «Más») y valor con `aria-live="polite"`.
- **ⓘ:** un `<button aria-label="Ayuda: <control>">` con el popover enlazado por `aria-describedby`.
  No se usa sólo `title`.
- Cada bloque es una `section` con un `aria-labelledby` que apunta a su título. Los pasos van en
  `ol` (el número es su orden).
- **Problemas de Guardar:** `aria-invalid` y `aria-describedby` en el campo, más el resumen en un
  `role="alert"`.
- El color nunca es la única señal: Probar usa ✓, ✗ e «IA» además del color, y lo propio lleva raya
  y texto «Cambiado en <repo>» en su ⓘ.

## Dependencias del motor y la API (no son de T247)

La UI las necesita. Mientras falten, se degrada: el control se deshabilita con su motivo en ⓘ o se
oculta.

| Falta | Pantalla | Mientras tanto |
| --- | --- | --- |
| Guardar en qué runner corre cada organización y mover su config | 0 | sólo «Compartido» |
| `scope.repo` en el evento, y que la fuente del proyecto excluya los repos separados | 1 | sin **Separar** |
| `label` de avisos y datos | 4a | `model/labels.ts`, con el id crudo de respaldo |
| Muestras por instalación | 4a, 6 | sin «Datos del aviso» ni Probar con muestra |
| Condiciones `all/any/not/ref` y guardadas (#445) | 4b, 9 | sólo filas planas |
| «No es eco» como guardada (actor del runner) | 4b | la fila `author_is_bot` + `neq` |
| Salidas por paso y `optional` (#443) | 3 | sin interruptor por salida |
| Notas del repo como bloque | 3 | oculto |
| Comodín `agent.*.failed` | 8 | la App escribe un flujo por agente |
| «Reintentar N» como paso | 8 | oculto |
| Resolver `issue.owner` al comentar y el permiso de quien contesta como dato del aviso | 8 | «Menciona» oculto; Comentar sin mención |
| Pasos guardados (compuesto A): dónde se guardan | 9, 4c | ver «Preguntas abiertas», 4 |
| «Hijos» (todos/alguno) | 10 | fuera del menú |
| Dry-run sobre un borrador por instalación | 6 | sin Probar |
| Columnas del board como dato de la fuente | 4b, 7 | sin validar la columna |

## Fuera de alcance

- Mostrar el board, las tarjetas, las corridas, la cola o lo que espera (P2341). Eso es de la
  bandeja (`/`, `/en-curso`, `/proximo`).
- La pantalla 2 · Tablero (retirada) y la repetición de la semana pasada (`replay`).
- Un flujo de aprobación dentro de la App: se decide en GitHub.
- Editar YAML en la App. «Ver por dentro» es sólo lectura.
- Versiones o «volver a la de ayer»: el runner no guarda versiones.
- La regla que se llama desde otra (compuesto B, descartada).
- El `/config` de sólo lectura actual (`features/config`) queda como está. Ver «Preguntas
  abiertas», 5.
- Los cambios del motor y la API de la tabla anterior.

## Preguntas abiertas

1. **¿La App va dentro de `apps/web` (supuesto) o en una app aparte?** El mockup la dibuja como
   producto propio, con su barra «ia-flow» y el menú de organización.
2. **¿Qué login usa?** El device flow que ya tiene la web o el OAuth de personas de la App
   (`/api/app/auth/token`). Con el segundo, la sesión de la App y la de la bandeja serían
   distintas.
3. **¿Tuteo o voseo?** El mockup y estos textos están en tuteo. `apps/web/CLAUDE.md` pide voseo en
   la documentación; la UI actual hay que revisarla.
4. **¿Dónde se guardan los pasos guardados (compuesto A)?** No hay un `blockKind` para ellos. Puede
   ser un `blockKind` nuevo (`steps`) en la fuente, o que la App los guarde aparte. Como se
   insertan como copia, el motor no necesita entenderlos.
5. **¿El `/config` de sólo lectura se retira cuando esté la App, o convive?**
6. **El color de «aviso / referencia / propio»:** en el mockup es el lima del acento. En v5 se
   propone `--info` para no gastar `--primary`, que es sólo para la acción principal. Hay que
   confirmarlo.
