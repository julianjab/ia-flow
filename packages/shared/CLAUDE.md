# packages/shared — Zod schemas + types

**Source-only** (no build step). Consumido por `apps/runner-v2` y `apps/web` como `@ia-flow/shared`.

## Contenido

- `src/inbox.ts` — el contrato entre `apps/runner-v2` y `apps/web`: la bandeja, el detalle de una
  tarea, las acciones, el device flow, el asistente y sus conversaciones, el stream. Cada Zod
  schema junto a su tipo (`z.infer`, el nombre sin sufijo `Schema`).
- `src/flows.ts` — los flujos que se configuran desde la web (`/api/flows`): repos, de dónde sale
  el estado (Status del issue o un Project), qué agente corre en cada columna, y el catálogo con
  que se arman. Además, el contrato de la **tarjeta de agente** (`ReadCardsSchema`, `AgentCard`,
  `CardAgent`, `CardCondition`…): lo que el runner lee de una config y la web edita. Su test de
  contrato es `apps/runner-v2/src/flows/cards/contract.test.ts`.
- `src/events.ts` — los eventos de una task que una tarjeta puede escuchar y sus campos (`TASK_EVENTS`,
  `TASK_FIELDS`), con los valores que fija el payload y la señal del intake que los prende. Lo amarra
  al payload real `apps/runner-v2/src/intake/eventCatalog.test.ts`.
- `src/canvas.ts` — el lienzo de eventos (`/api/events/*`, `/api/canvas/*`): los tipos que conoce
  el runner, el esquema de cada uno (declarado o inferido de sus muestras) y las pipelines que se
  arman sobre ellos desde la web.
- `src/improvements.ts` — las mejoras que propone un agente fuera de una conversación (la
  retrospectiva) y esperan en la bandeja: `GET /api/improvements`, abrirlas o descartarlas.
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
- **Accessors puros de un tipo del contrato** (p. ej. `canvasUseId`, el id de un `CanvasUse` que
  puede ser texto u objeto): una línea, sin I/O ni reglas de negocio, usada por los dos lados. Sí;
  la lógica que decide algo con esos datos, no.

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
