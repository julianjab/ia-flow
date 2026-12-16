<!-- GENERADO por scripts/sync-plugin-docs.ts desde .claude/skills/ia-flow-agent-authoring/references/pipelines.md. No editar: cambiá la fuente y corré `bun run plugin:sync`. -->

# Pipelines — el disparo

Schema: `PipelineDoc` en `packages/agent-engine/definitions/src/schema.ts`. Semántica:
`packages/agent-engine/core/CLAUDE.md` § "Salidas de un agente" y § "Ejecuciones"; la forma v3
(`exits`, `outcomes`) en `packages/agent-engine/definitions/CLAUDE.md`. Ejemplos:
`packages/agent-engine/datasources/yaml/src/tests/fixtures.ts`.

## Qué eventos hay (`on`)

El intake (`resolve_task`, en `runner.yaml`) convierte cada webhook crudo (`github.<evento>`) en
un evento de task. El mapeo está en `packages/github/webhook/src/locate.ts`:

| `on` | Cuándo | Campos propios en la raíz del payload |
| --- | --- | --- |
| `issue.created` | un item nuevo en el board | — |
| `issue.status_changed` | cambió el Status de la card. Con un board de Project v2 de una **org**, por el webhook `projects_v2_item`; con `board: { kind: issues }`, por un label `status:*` puesto (`to` es la columna) | `from`, `to`, `sender` |
| `issue.opened`, `issue.labeled`, `issue.unlabeled` | webhook `issues` del repo (no depende del board: es la señal de un Project v2 de cuenta personal, que no emite `projects_v2_item`) | `action`, `label` (el que se puso o sacó), `sender` |
| `projects_v2_item.edited` | cambió otro campo de la card | `action`, `fieldName` |
| `issue_comment` | comentario creado en el issue o en su PR (o respuesta en el hilo de Slack del pedido de review, `intake/slack.ts`) | `body`, `author`, `commentId`, `action` |
| `pull_request`, `pull_request_review` | un PR que cierra un issue de la task | `action`, `pr.*`; en review: `state`, `reviewer`, `body` |
| `check_suite`, `workflow_run` | CI `completed` de un PR de la task | `conclusion`, `status`, `name`, `branch`, `sha`, `url`, `prNumber` |
| `issue.unblocked` | se mergeó el PR del último bloqueador (`intake-unblock`) | — |
| `agent.<id>.<salida>` | un agente terminó eligiendo esa salida (lo publica el engine) | `agent`, `exit`, `pipeline`, `execution`, `payload` (lo que entregó en `submit_<salida>`), `summary`, `claimed` |
| `agent.<id>.failed`, `agent.<id>.interrupted` | un agente falló o lo interrumpieron | `error`, `handledBy`, `origin` / `interruption`, `origin` |
| `pipeline.<id>.exhausted` | la pipeline agotó su `maxRuns` | `counter`, `max` |

Todos llevan además `item.*` y `task.*` (ver `variables.md`). El intake no publica nada para un
repo fuera del catálogo (`repos/`), una card de otro board, ni una task que no cumple el `when`
del intake (`with.when` de `resolve_task` en runner.yaml: qué tasks toma este runner).

## Filtros, de lo general a lo particular

1. `scope` — el runner le pone `projectId: <id>` (la clave en `sources.projects` de
   `runner.yaml`) a cada pipeline del proyecto (`src/engine/withScope.ts`); los YAML de ejemplo lo
   escriben igual, para que se lea.
2. `on` + `when` de la pipeline (`ConditionRows`: `{ field, op, value | valueFrom, logic }`; ops
   en el schema). Barato y determinístico: filtrá acá todo lo que se pueda.
3. `whenText` de la pipeline — un modelo decide (capacidad `whenText` → agente
   `text-classifier`). Sólo después del `when`. Sin veredicto, no corre.
4. `when` / `whenText` de cada paso del `do`.

`when` de varias filas se pliega de izquierda a derecha, **sin precedencia**: cada fila hace AND
(o OR con `logic: or`) con el resultado acumulado hasta ahí — `[A, B, C(or), D]` es
`((A∧B)∨C)∧D` (ver `Condition.ts`). Un campo
ausente vale `undefined`: `eq` falla, pero `neq`/`notIn`/`notContains` pasan.

## Quién gana

- `exclusive: true` + `position`: si alguna de las que matchean es exclusiva, corre la exclusiva
  de menor `position` más cualquier otra con `position` todavía menor; si ninguna lo es, corren
  todas (`engine/DispatchPlanner.ts`).
- `firstMatch: true`: `do` es una lista de alternativas, corre el primer paso cuyo `when` pasa.
  El orden es la prioridad (el caso específico antes que el genérico).
- `enabled: false` apaga una pipeline sin borrarla.

## La task ocupada

| Clave | Default | Úsala |
| --- | --- | --- |
| `ifRunning` | `wait` | `interrupt` cuando el evento invalida lo que hace el agente (la card cambió de columna); `skip` para lo que no vale la pena encolar. `interruptOn` (`[{ on, when, reason }]`) limita qué eventos interrumpen; `interruptReason` (o el `reason` del filtro) es lo que lee el agente y el aviso de que paró — plantilla contra el payload (`le pusieron {{label}}`), si no, el `engine.interrupt.reason` del runner. Con `wait`/`interrupt`, al tomar su turno el runner relee la card y la regla vuelve a pasar su `when`, el `when` de sus pasos (si ninguno correría, tampoco ella) y la `guard` que trae el evento (ver "Un intérprete"): si la ejecución anterior la movió (ej. el review la devolvió a Build), no corre |
| `ifQueued` | `replace` | `keep` donde cada evento cuenta (comentarios): con `replace`, el segundo borra al primero. `merge`: los que esperan turno corren en UNA ejecución — el primero dispara y el resto le llega al inbox, en orden. Una lista `[{ on, when?, mode }]` decide por evento: la primera regla que pasa da el modo y cada regla es su propio carril de cola (comentarios `keep` y status `replace` en la misma pipeline); lo que no pasa ninguna, `replace` |
| `supersedes` | — | Lo que esta pipeline hace también: mientras espera turno, otra corrida que espera y cae acá no arranca. Por id de pipeline (`[pr-conflict]`) o por filtro sobre el evento de la otra corrida (`[{ on: [build.requested], when: [ { field: reason, op: eq, value: pr_conflict } ] }]`) |
| `ifInjected` | `run` | Sólo para una pipeline SIN agentes (un intérprete): `skip` no corre si el evento ya lo recibió la ejecución de la task (se le inyectó al agente que corre, o despertó su pausa) — si no, le pediría a otro agente lo que el que corre ya está leyendo |
| `ifPaused` | `supersede` | `wait` para reglas que pueden no hacer nada (un triage): no se lleva puesta la espera del CI |

Los `injects` del agente que corre se evalúan ANTES: un evento que acepta se le inyecta y ninguna
pipeline con agentes arranca por él.

## Pasos del `do`

| Paso | Forma |
| --- | --- |
| agente | `{ agent: <id>, brief?, briefs?, briefKey?, when?, whenText?, report?: null, withoutActions?, exits? }` — `brief` se antepone al prompt: por qué corre en ESTE momento. `briefs: { <valor>: texto, default? }` + `briefKey: <campo>` lo eligen al correr por el valor de un campo del evento (la `reason` del pedido): un paso por variante del agente, no uno por razón; el texto se interpola con el prompt. `report: null` y `withoutActions: [<id>…]` lo dejan mudo en ese paso (un gate que sólo vota: sin reporte ni, p. ej., `review_pull_request`). `exits` elige qué salidas ofrece en este paso (ver "Las salidas de un paso") |
| acción | `{ action: <id>, with?, options?, when? }` — `with` con `{{...}}` se resuelve al correr |
| pausa | `{ pause: <id>, branches: { <nombre>: { on, when?, to? } }, timeout: { after: 30m, to? } }` |
| emit | `{ emit: <tipo>, payload?, inherit?, detach?, guard?, scope?, forEach? }` — `inherit: true` manda el payload entero del evento con `payload` encima; `detach: true` publica y sigue (el consumidor espera su turno como un evento de afuera: puede pausar y no hay deadlock); `guard: true` (o filas) hace que el consumidor revalide el `when` de este paso al tomar turno. Ver "Un intérprete" |
| otros | `http`, `function` — ver `packages/agent-engine/definitions/src/factories/` |
| reuso | `{ ref: <id> }` — un paso declarado antes en el mismo `do` |
| grupo | `{ parallel: [<pasos>], id, until: { all\|any: <salida(s)> }, advisory?: [<ids>], exits: { passed?: { default }, failed?: { default } } }` — ver abajo |

### Grupo `parallel` — varios agentes a la vez

```yaml
- parallel:
    - { agent: reviewer, brief: … }
    - { agent: e2e-visual-qa, when: [ { field: item.repos, op: contains, value: tienda-web } ] }
  id: gate
  until: { all: [ approved, passed ] }   # todos los que corrieron eligieron una de ésas
  exits:
    passed: { default: [ … ] }
    failed: { default: { action: update_issue, with: { status: Build } } }
```

- Los miembros corren a la vez en la misma ejecución; cada uno con su `when` y su reporte.
- **Las salidas de un miembro no tienen destino**: son veredicto y reporte. Sus `to` (los del
  agente) no corren dentro del grupo, y `routes.<miembro>` con `to` no carga. La transición es del
  grupo (`passed` / `failed`): `exits.<veredicto>.default` (sin él, termina ahí) o
  `outcomes.<grupo>.<veredicto>` en la pipeline. `routes: { passed: { to } }` es la forma vieja:
  carga con un aviso.
- Un miembro saltado por su `when` no cuenta. Uno que falla, o termina sin salida, hace fallar al
  grupo: corre el `onError` de la pipeline/proyecto UNA vez.
- `advisory: [<ids>]` marca miembros **consultivos**: corren y publican su reporte, pero no votan
  ni hacen fallar al grupo (un e2e contra un entorno compartido, que todavía no es gate
  confiable). `until` nombra salidas de los que votan, y al menos uno tiene que votar.
- Un miembro no puede pausar (ni `waits`). Cada miembro lee sólo lo que SUS `injects` aceptan.

## Qué hace la pipeline con cada salida (`outcomes`)

```yaml
outcomes:
  triage.actionable: { ref: refiner }        # <agente>.<salida>: pasos (refiner, un paso del do)
  not_actionable: end                         # <salida> a secas si un solo paso del do la declara
  gate.failed: { action: update_issue, with: { status: Build } }   # el veredicto de un grupo
```

`outcomes` reclama una salida que el agente (o un grupo) declaró: corre eso en vez de su
`default`. Nunca crea salidas: una que nadie declara, ambigua, o de un paso que no está, no carga
y el error dice qué hay. Encadenar agentes va acá; los ciclos entre agentes se rechazan al cargar:
un "vuelve a build" es un cambio de status que dispara otra pipeline.

`routes.<agentId>` sigue para lo que no es un destino: su `onError`, `onInterrupt` y `report` en
esta pipeline (y `onError`/`onInterrupt`/`report` sueltos, para toda la pipeline).
`routes.<agentId>.routes.<salida>: { to }` es la forma vieja de `outcomes` (carga con un aviso) y
`null` (eliminar la salida) no existe en v3: si una salida no debe llevar a nada en esta pipeline,
`outcomes.<agente>.<salida>: end`. La misma salida en `routes` y en `outcomes` no carga.

### Las salidas de un paso (`exits` del paso)

Sin `exits`, el paso ofrece todas las salidas del agente menos las `optional`. Con `exits`, es una
lista blanca: el modelo ve sólo ésas, en el orden del agente, y cada una puede cambiar su texto y
su reporte para este paso.

```yaml
do:
  - agent: epic-steward
    exits:
      resolved: {}                                  # una optional del agente: acá sí se ofrece
      escalate:
        description: La duda sigue en pie y hace falta una persona.   # reemplaza la del agente
        report: null                                # sin comentario en este paso
outcomes:
  escalate: end
```

- Cada entrada es `{}` o `{ description?, report? }`. El destino no va acá: lo pone el `default`
  del agente o `outcomes`.
- Nombrar una salida que el agente no declara no carga, y un `exits: {}` vacío tampoco.
- `outcomes` sólo reclama salidas que algún paso ofrece. Una `optional` que ningún paso nombra, o
  una que el `exits` del paso dejó afuera, no carga en `outcomes`.
- Reemplaza al viejo `routes.<agente>.routes.<salida>: null`. Un `null` sobre una salida
  `optional` no carga: se cambian los dos juntos (la salida pasa a `optional` en el agente y se
  borran los `null` de las pipelines).

Reaccionar a cómo terminó un agente sin que la pipeline del agente lo sepa es otra pipeline:
`on: [agent.reviewer.approved]` (con `when` sobre `payload.*`, `claimed`, …).

## Un intérprete: el «cuándo» de varios agentes en un lugar

Una pipeline SIN agentes escucha lo crudo (status, labels) y emite el pedido de trabajo de cada
agente con una `reason`; cada agente escucha su pedido y no repite la guarda:

```yaml
# pipelines/01-board.yaml — el intérprete: el primer paso que pasa decide
id: board
on: [ issue.status_changed ]
firstMatch: true
ifInjected: skip                       # si el agente que corre ya lo leyó, no lo pide de nuevo
emitDefaults:                          # lo que lleva cada emit que no lo dice (un paso lo pisa)
  guard: true                          # el consumidor revalida el `when` del paso al tomar turno
  inherit: true                        # la task entera viaja en el pedido
  detach: true                         # no espera al consumidor
do:
  - emit: build.requested
    when: [ { ref: build-lane }, { field: from, op: eq, value: Review } ]
    payload: { reason: reentry }
  - emit: build.requested
    when: [ { ref: build-lane } ]
    payload: { reason: arrival }

# pipelines/20-build.yaml — el consumidor: sin guarda propia
id: build
on: [ build.requested ]
ifRunning: interrupt
ifQueued:
  - { on: [ build.requested ], when: [ { field: reason, op: eq, value: comment } ], mode: keep }
supersedes:
  - { on: [ build.requested ], when: [ { field: reason, op: eq, value: pr_conflict } ] }
maxRuns:
  - { counter: review-loop, max: 3, counts: [ { on: [ build.requested ], when: [ { field: reason, op: eq, value: reentry } ] } ] }
  - { counter: ci-red, max: 2, counts: [ { on: [ build.requested ], when: [ { field: reason, op: eq, value: ci_red } ] } ], resetOn: [ { on: [ ci.passed ] } ] }
do:
  - agent: implementer
    briefKey: reason
    briefs:
      arrival: "Implementá el PRD."
      reentry: "El review pidió cambios: leelos en el PR y corregí."
```

Una reacción que sólo corta al agente que corre (una persona puso `blocked`) no necesita pasos:

```yaml
id: blocked-by-person
on: [ issue.labeled ]
when: [ { field: label, op: eq, value: blocked } ]
ifRunning: interrupt                   # sin `do`: sólo interrumpe (sin interrupt, no carga)
```

Si un `on` no está en el catálogo de eventos ni lo emite ningún `emit` de la fuente, el runner avisa
al cargar (un typo, o un evento que publica una acción propia: declaralo en `events/`).

## Loops — la trampa de siempre

Un loop entre agentes (review → build → review) pasa por eventos: nada en el grafo lo corta, y el
tope de profundidad tampoco (el eco del webhook vuelve con `depth` 0). Ponele `maxRuns` a la
pipeline que lo cierra:

```yaml
maxRuns:
  max: 3
  counter: review-loop                 # opcional; lo comparten las pipelines que lo nombran
  counts:                              # sólo lo que hace el bot cuenta
    - { on: [ issue.status_changed ], when: [ { field: sender, op: matches, value: '\[bot\]$' } ] }
  resetOn:                             # una persona interviene → ronda nueva
    - { on: [ issue_comment ] }
  onExhausted:                         # acciones; corren EN VEZ de la pipeline
    - { action: post_notice, with: { summary: … } }
    - { action: update_issue, with: { addLabels: [ blocked, runs-cap ] } }
```

Varios topes en una pipeline (uno por razón) van en una lista: cada uno con su `counter` y su
`counts`; si alguno de los que cuentan el disparo está agotado, corre SU `onExhausted` y no se
cuenta ninguno.

`onExhausted` es opcional: al agotarse, el engine publica `pipeline.<id>.exhausted` con la task del
evento que la agotó (`owner`, `repo`, `number`, `item`, `task`, `pr`), y en `trigger` el `type` y el
`payload` de ese evento: lo que el aviso de `onExhausted` leía como `{{url}}` es
`{{trigger.payload.url}}`. Un flujo que lo escucha hace lo mismo, y puede filtrar o tener sus propios
pasos:

```yaml
id: review-loop-capped
on: [ pipeline.review.exhausted ]
when:
  - { field: item.labels, op: notContains, value: blocked }
do:
  - { action: post_notice, with: { summary: … } }
  - { action: update_issue, with: { addLabels: [ blocked, runs-cap ] } }
```

Para destrabar a mano, la acción `reset_runs` (en una `taskActions`) pone la cuenta en cero.

Una pipeline sobre `issue.status_changed` con `to: Build` cuyo agente termina moviendo la card
a `Build` se re-dispara con su propio eco. Revisá, para cada salida: ¿el estado en que deja la
task todavía pasa el `when`? `engine.interrupt.ownSenders` (runner.yaml) evita que el eco
interrumpa, pero no que re-dispare.
