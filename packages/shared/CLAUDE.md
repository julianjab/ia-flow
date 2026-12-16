# packages/shared — Zod schemas + types

**Source-only** (no build step). Consumido por `apps/runner-v2` y `apps/web` como `@ia-flow/shared`.

## Contenido

- `src/inbox.ts` — el contrato entre `apps/runner-v2` y `apps/web`: la bandeja, el detalle de una
  tarea, las acciones, el device flow, el asistente y sus conversaciones, el stream. Cada Zod
  schema junto a su tipo (`z.infer`, el nombre sin sufijo `Schema`).
- `src/app.ts` — el acceso de personas a la App: `AppInfo`, el canje del `code` de OAuth (`AppToken`),
  las instalaciones de quien entró (`can_admin`, `runner`) y sus repos (`flow`).
- `src/appScopes.ts` — la App de configuración: los ámbitos de una instalación (repo o Project v2),
  prender o apagar su flujo (separar un repo de su Project, volver) y «pausar todo».
- `src/blocks.ts` — los bloques de la fuente de un ámbito (agentes, flujos, eventos, condiciones,
  políticas y pasos con nombre, la fuente): la forma laxa que edita la web, el índice,
  `BlockProblem`, guardar con `if_rev`, validar y exportar. Paridad con los schemas estrictos del engine: `apps/runner-v2/src/app/blocksParity.test.ts`.
- `src/appEvents.ts` — probar el flujo de un ámbito en seco: el catálogo de eventos de su fuente
  (`EventTypeInfo`, proyección del `EventCatalog`), las muestras (`EventSample`), las acciones con su
  JSON Schema (`ActionInfo`), el dry-run (`DryRunRequest`/`DryRunResult`) y el replay de los eventos
  guardados del ámbito (`ReplayRequest`/`ReplayResult`).
- `src/improvements.ts` — las mejoras que propone un agente fuera de una conversación (la
  retrospectiva) y esperan en la bandeja: `GET /api/improvements`, abrirlas o descartarlas.
- `src/events.ts` — los eventos de una task y sus campos (`TASK_EVENTS`, `TASK_FIELDS`), con los
  valores que fija el payload y la señal del intake que los prende. Lo usa el loader para validar
  los `when` (`apps/runner-v2/src/intake/taskEventCatalog.ts`) y lo amarra al payload real
  `apps/runner-v2/src/intake/eventCatalog.test.ts`.
- `src/cache.ts` — decorator `@memoize` (cache genérico por método/instancia). Ver más abajo.
- `src/index.ts` — Re-export barrel.

## Rol arquitectónico

Es el **contrato**, no una librería de utilidades. Su única razón de existir: que el runner y la web
no puedan discrepar sobre la forma de los datos que cruzan la red.

- Va acá lo que **ambos lados** necesitan: schemas de request/response, tipos derivados y
  enums/constantes del contrato.
- **No** va acá: lógica de negocio, helpers de formato usados por un solo lado, tipos internos
  del runner (viven en `apps/runner-v2/src`), ni nada con I/O.
- Si dudas: si al borrar `apps/web` el símbolo sigue teniendo sentido para el runner **y**
  viceversa, pertenece aquí. Si no, vive en la app.
- **Excepción deliberada — `cache.ts`:** no es parte del contrato de red, es una utilidad
  transversal (sin estado de dominio, sin I/O, sin dependencia de schemas). Vive acá porque
  tanto `apps/runner-v2` como cualquier `packages/*` la pueden necesitar, y `packages/shared` es el
  único paquete fuente que todos ya importan — no porque encaje en "contract-only". No agregues
  más utilidades genéricas acá sin pensar si de verdad no encajan mejor en el paquete que las usa.

## Cache — `@memoize`

`src/cache.ts` expone un decorator de método para memoizar resultados por instancia, en vez de
armar a mano un `Map<key, {value, at}>` junto a la clase.

```ts
import { memoize, invalidateMemoized, peekMemoized } from '@ia-flow/shared'

class BoardReader {
  @memoize({ ttlMs: 5 * 60_000, key: () => 'meta', bypass: (opts) => opts?.refresh === true })
  private loadMeta(opts?: { refresh?: boolean }) { /* ... */ }
}
```

- **Storage por instancia** (`WeakMap` por `this`): dos instancias no comparten cache, y muere con
  la instancia.
- **`ttlMs`** (default: hasta invalidar), **`key`** (default: `JSON.stringify(args)`; una key
  constante cuando un flag tipo `refresh` NO debe partir el cache), **`bypass`** (saltar la lectura
  sin dejar de repoblar).
- **Las promesas en vuelo se comparten**: dos llamadas concurrentes dedupean sobre la misma. Un
  `reject` no se cachea.
- **`invalidateMemoized(instance, methodName?)`** dropea un método o la instancia entera;
  **`peekMemoized(instance, methodName, key)`** lee sync una entrada ya resuelta.
- Requiere `experimentalDecorators: true` en el `tsconfig.json` del paquete que lo usa, y que Bun
  corra con `--cwd` de ese paquete: Bun toma la opción del tsconfig del directorio desde el que
  corre y sólo aplica la forma legada del decorator, no la TC39.

## Reglas

- **No runtime deps** salvo Zod. Nada de axios, fs, path, bun:*, browser APIs. Debe correr en ambos entornos.
- **Cualquier cambio a schemas** requiere pasar por el subagent `shared-schema-guardian` antes de PR (audita usos en runner + web).
- **Rompiendo compat:** si cambias un schema existente, busca todos los `.parse()` y ajústalos en la misma pasada.
- **Sin código muerto:** un export que ni el runner ni la web importan no va acá. Los tests del
  contrato viven del lado que lo usa (`runnerApi.test.ts`, los `api.test.ts` de la web).

## Comando

```bash
bun run test           # bun test
```
