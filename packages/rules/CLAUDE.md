# @ia-flow/rules

Las dos piezas puras con las que el engine y la web leen una config YAML: una **condición**
(`Condition`, el `when` de una pipeline, de una acción de la bandeja o de un dashboard) y una
**plantilla** (`render`: los `{{path}}`).

## Qué es y qué NO es

Sin dependencias, sin I/O, sin saber de agentes, pipelines, eventos ni Vue: una condición se evalúa
contra un objeto cualquiera y una plantilla se resuelve contra otro. Por eso puede importarlo
la web (que no puede traer el engine) y el engine a la vez, y el `when` significa **lo mismo** en
los dos lados.

Si necesitás el contexto de una pipeline (`PipelineExecutionContext`) para armar el objeto, eso es
del engine (`templateRoot`): acá no entra.

## Estructura

```
src/
├── Condition.ts          ops, `and`/`or` en cadena de izquierda a derecha, grupos `all`/`any`,
│                         `not`, `matches` con regex compilada
├── ConditionCatalog.ts   condiciones con nombre: `resolveRefs`, `checkCatalog`, `refsOf`
├── template.ts           render / renderText / hasTemplate / substituteRefs (y su wrapper substituteVars)
└── tests/                los tests
conformance/
└── conditions.json       la suite de conformidad del AST (ver abajo)
```

## Condiciones con nombre (`ref`)

- Una fila puede ser `{ ref: <id> }`: una condición del catálogo (`ConditionCatalog`, id → nodo
  con `description` y `on` opcionales). **`Condition` no resuelve `ref`**: tira si le llega uno.
  Quien carga la config llama antes a `resolveRefs` (el engine en `SourceBuilder.build`, la web al
  leer un dashboard; el lienzo del runner resuelve sus condiciones guardadas por su cuenta).
- `resolveRefs` tira con un id que no existe, un ciclo (`a → b → a`) o una condición con `on` que
  no cubre los eventos de quien la usa (`options.events`). El `logic` del `ref` pasa al nodo que
  lo reemplaza; el de la condición nombrada se descarta.
- `checkCatalog` valida un catálogo entero al cargar (un `ref` roto no espera a usarse); `refsOf`
  lista los ids que usa una lista, sin resolverlos («se usa en N»).
- `not` niega una fila, sin `logic` propio; adentro de un `any` las filas no llevan `logic`.

## Suite de conformidad

`conformance/conditions.json`: pares condición + payload + resultado (o el código de error que da
armarla: `unknown_ref`, `cycle`, `invalid`), con su `catalog` para los `ref`. La corre
`tests/conformance.test.ts`, y está pensada para cualquier otro evaluador del mismo AST
(pulse-flow, el CRM): un cambio de semántica se ve acá primero. Un caso nuevo va al JSON, no al test.

```bash
bun run --cwd packages/rules test
bun run --cwd packages/rules typecheck
```
