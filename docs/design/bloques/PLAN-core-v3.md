# Plan — core v3: las salidas de un agente son eventos (T98)

Fecha: 13 dic 2026. Estado: plan, sin código. Contexto: [PRD.md](PRD.md) §3 y §6, [ADR.md](ADR.md).
Lo que ya está hecho del plan del PRD: catálogo de eventos y validación de los `when` (#418),
condiciones con nombre (#417), `choose` y políticas con nombre (#419), replay en seco (#420).

## Qué cambia y qué no

Hoy un agente termina eligiendo una salida con `submit_<salida>` y el `StepRunner` corre, dentro
de la misma ejecución, su `report` y después los destinos que resuelve una cascada de cuatro niveles
(`resolveRoutes`: proyecto > pipeline > agente > paso; `routing/ExitRoutes.ts`). Los `onError`,
`onInterrupt` y `onExhausted` son ramas aparte de esa cascada.

En v3 la salida es un **evento** `agent.<id>.<salida>` con el payload del `submit_<salida>`. Quien
lanzó al agente la atiende en `outcomes` de su flujo (en la misma ejecución, como hoy); lo que el
flujo no atiende lo atiende el **default** de la salida, que es un flujo más que escucha ese evento;
`outcomes.<salida>: end` reclama sin hacer nada. `failed` e `interrupted` son salidas reservadas que
publica el engine, y los `onError`/`onInterrupt` del proyecto pasan a ser flujos sobre
`agent.*.failed` y `agent.*.interrupted`. Agotar `maxRuns` no es del agente: la pipeline publica
`pipeline.<id>.exhausted` y `onExhausted` pasa a ser un flujo sobre ese evento. Lo que NO cambia: `report` corre antes de publicar;
el resultado de una acción no es un evento (vive en `steps.<id>`); las pausas, interrupciones,
`maxRuns`, `ifRunning`, retenidos, reentrega y worktrees siguen como están.

En la config de producción (`ai-development-flow`): 11 agentes declaran `routes`, 21 pipelines las
sobrescriben y hay 13 overrides `null` (salidas apagadas). Todo eso tiene que seguir corriendo igual
por adaptador hasta que la config se reescriba.

## Las piezas, en orden

Cada pieza es un PR sobre `main`, con la config de producción corriendo sin tocarse, y se verifica
con el replay (#420) contra la copia de la base de producción: diff cero salvo lo que la pieza
declara como esperado.

### P0 — Base (sin código del core)

- #409 a `main` (T103). Después, en este orden y cada paso con `bun run check` en verde antes de
  pedir el merge:
  1. #418 (catálogo de eventos, 5 commits) se rebasea sobre `main` y se mergea. Es la base de las
     otras dos: #419 toca `SourceBuilder.pipeline()` en las mismas líneas y #417 agrega `conditions/`
     al lado de `events/` en el datasource YAML.
  2. #419 (`choose`, políticas, 8 commits) se rebasea sobre `main` con #418 adentro. Conflicto
     esperado en `SourceBuilder.pipeline()`: se queda el `context(path, local, agentId, on)` de #418
     y encima el registro de las alternativas del `choose` en `local`.
  3. #417 (condiciones con nombre, su sesión) se rebasea al final: resuelve `ref` en la primera
     pasada de `build(docs)` y mi validación de campos corre en `Condition.fromRows`, así que no se
     pisan; sólo chocan las listas de carpetas del datasource (`conditions/` + `events/`).
  Hasta que #409 esté en `main` no se toca ninguna rama: ni `feat/web-flows` ni la de #417.
- Replay de referencia (T106): engine actual contra la base de producción, diff cero. Ese informe
  es el punto de comparación de todo lo que sigue.

### P1 — Publicar la salida como evento (sin que nadie la escuche)

- `StepRunner.runDue`: cuando un agente elige salida, después del `report` y antes de los destinos,
  publica `agent.<id>.<salida>` con `deriveEvent` (hereda scope y `executionId`: no espera a su
  propia ejecución). Payload: `{ agent, exit, pipeline, execution, payload: <lo del submit>,
  summary, claimed }`. `claimed` = la pipeline que lo corre tiene destino para esa salida.
- Reservadas: `agent.<id>.failed` desde el camino del `onError` (con `error`), `agent.<id>.interrupted`
  desde el del `onInterrupt` (con el `InterruptionReport`), `pipeline.<id>.exhausted` desde
  `maxRuns` (con el contador). Decidido (T107, 13 dic): `exhausted` es de la pipeline/política, no
  del agente; PRD y ADR ya lo dicen así.
- Catálogo: `SourceBuilder` declara en el `EventCatalog` (#418) un evento por agente y salida, con
  los campos de arriba, así un `when` sobre ellos se valida al cargar.
- Verificación: el replay no reporta diferencias en los eventos existentes; los `agent.*` nuevos
  aparecen en la base con cero decisiones (el replay los lista aparte por prefijo, no los compara).
- Riesgo: `maxEventDepth` (10) cuenta el `+1` del evento de salida; una cadena larga dentro de una
  misma ejecución podría tocar el tope. Se mide con el replay antes de P3.

### P2 — `outcomes` en la pipeline, como azúcar de lo que hay

- `PipelineDoc.outcomes: { <agente>.<salida> | <salida>: pasos | end }`. El builder lo compila a
  los overrides de hoy (`routes.<agente>.routes.<salida>.to`, `end` → `END`), así que corre igual:
  misma ejecución, mismo orden, misma validación del grafo.
- La forma vieja (`routes:` en la pipeline, con `null`) sigue valiendo; las dos juntas sobre la
  misma salida es error de carga.
- Verificación: diff cero. Permite reescribir pipelines de producción a `outcomes` sin cambiar
  comportamiento (PR aparte en claw-agents, opcional en esta fase).

### P3 — El default de una salida es un flujo

- Las rutas base del agente (`routes.<salida>.to`, hoy sólo acciones) pasan a ser el `default` de la
  salida. El engine arma por cada una una pipeline implícita `agent-default/<id>/<salida>` que
  escucha `agent.<id>.<salida>` con `when: claimed eq false` y corre esas acciones; la fuente las
  expone junto a las declaradas (`PipelineSource.list`).
- `StepRunner` deja de correr en la ejecución los destinos que vienen del nivel agente cuando la
  pipeline no los sobrescribió: los corre el flujo default por el evento. Los destinos del nivel
  pipeline/paso (`outcomes`) siguen en la ejecución.
- Los `onError`/`onInterrupt` del proyecto se compilan igual a flujos implícitos sobre
  `agent.*.failed` / `agent.*.interrupted` (`on` con comodín por agente, o un evento por agente
  expandido al cargar). El `onError` de pipeline y de paso siguen en la ejecución.
- Regla nueva que hay que hacer cumplir al cargar: **un default no puede pausar** (`wait-ci` como
  destino base de `build` existe hoy): el flujo default corre anidado y una pausa anidada falla. El
  adaptador deja esos destinos en la ejecución con un aviso y la migración los mueve a `outcomes`.
- `submitSchemaFor`: el `submit_<salida>` sigue pidiendo al modelo el input de los destinos, también
  de los del default (viajan en el payload del evento como `payload.<pasoId>`).
- Verificación: el replay compara "destinos efectivos" = los de la ejecución + los del flujo default
  que escucharía la salida; hay que extender `routeNow` en `replay.ts` para sumar los dos. Diff cero.
  Diferencia esperada y aceptada: los destinos default corren en un despacho propio (misma traza,
  otra ejecución anidada): cambia la forma de la traza, no lo que pasa.

### P4 — La forma nueva en el YAML, con la vieja por adaptador

- `AgentDoc.exits: { <salida>: { description, input (schema), default?: pasos | end } }` reemplaza a
  `routes`; `when` (texto) pasa a `description`. `routes` se acepta con aviso de deprecación y se
  traduce a `exits`.
- `PipelineDoc.outcomes` ya existe (P2); `routes.<agente>.routes.<salida>: null` se traduce a
  `outcomes.<agente>.<salida>: end` con aviso.
- Los `onError`/`onInterrupt` de `source.yaml` se aceptan con aviso y se traducen a flujos.
- Config de producción: PR en claw-agents que reescribe los 11 agentes y 21 pipelines a la forma
  nueva. Verificación: replay con la config vieja y con la nueva contra la misma base, diff cero
  entre sí y contra la referencia de P0.

### P5 — Retirar la cascada

- `resolveRoutes` queda con dos niveles: `outcomes` del flujo (en la ejecución) y el default de la
  salida (un flujo). `RouteOrigin` pierde `project`. `PipelineGraph` deja de rechazar ciclos entre
  agentes por rutas (ya no hay rutas entre agentes: un agente que lanza a otro lo hace en
  `outcomes`, y un loop pasa por un evento con `maxRuns`/`maxEventDepth` como tope).
- El adaptador de `routes` se mantiene una versión más y se retira cuando claw-agents ya corre la
  forma nueva.
- Verificación: diff cero; la suite del core como especificación (los tests de rutas se reescriben
  a `outcomes`/default, mismos casos).

**Hecho (T116).** `resolveRoutes` queda en paso > pipeline > agente; el proyecto atiende sólo el
`onError`/`onInterrupt` que nadie define ni corta (`withProject`), y su `report` ya no carga.
`PipelineGraph` **sigue** rechazando ciclos entre agentes: un agente no puede apuntar a otro
desde sus rutas base (`Agent` lo rechaza desde antes del v3), así que el único ciclo posible es
por `outcomes`, que corre entero en la ejecución y no tiene tope. El adaptador de `routes` sigue
hasta que claw-agents corra `exits` (T119).

## Qué pasa con #417, #418 y #419

- #418 (catálogo): P1 le suma los eventos `agent.*`; el `when` de un flujo sobre una salida se
  valida como cualquier otro.
- #417 (condiciones con nombre): `outcomes.<salida>` acepta `when` con `{ ref }` desde P2 sin
  trabajo extra; las condiciones `claimed`/`unclaimed` pueden ser de fábrica.
- #419 (`choose`, políticas): sin cambios; `pipeline.<id>.exhausted` (P1) sale de la política de la
  pipeline, y la política gana `exhausted: pasos` como atajo del flujo sobre ese evento en P4.

## Riesgos y cómo se acotan

- **Orden y tiempo.** Hoy el destino de una salida corre en la misma ejecución, antes de que el
  siguiente evento llegue; en v3 el default corre en un despacho propio. Un `update_issue` que mueve
  la card produce el mismo webhook que hoy. Lo que dependía de que el destino terminara antes de
  cerrar la ejecución (la marca Working, `lastRunAt`) se revisa en P3 con la traza real.
- **Pausas en defaults** (arriba): regla de carga + migración.
- **Volumen de eventos.** Un evento más por salida de agente (decenas por día): el `event_log` y
  la bandeja los muestran; se agrupan bajo su ejecución en la web (cambio chico en `apps/web`).
- **Replay como criterio.** Sin la copia de la base de producción (T106) el plan no tiene su
  verificación: P1 no arranca sin el informe de referencia de P0.
- **Segundo sistema.** Cada pieza conserva la vieja por adaptador; nada se retira hasta P5 y sólo
  con claw-agents ya migrado.

## Estimación

P0 2 días (depende de #409) · P1 2–3 días · P2 2 días · P3 4–5 días · P4 3 días + PR de config ·
P5 2 días. Unas tres semanas de trabajo efectivo, en PRs independientes y mergeables.
