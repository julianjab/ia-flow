# ADR — Un motor de bloques (engine v3) reemplaza al engine del runner

Fecha: 13 dic 2026. Estado: aceptado (P2247, P2250). Contexto completo y modelo: [PRD.md](PRD.md).

## Contexto

El runner corre sobre `@ia-flow/agent-engine` con un modelo en el que el evento es un string sin
schema, las condiciones son filas planas sin nombre ni precedencia, los eventos de negocio derivados
viven en TypeScript dentro del intake, y qué pasa después de un agente se resuelve en una cascada de
cuatro niveles de rutas. En paralelo, pulse-term tiene su propio motor de automatizaciones (Rust)
con el mismo modelo conceptual y ninguna pieza en común. El PRD mide esa distancia y la inventaría.

## Decisión

1. **Un único motor de bloques en TypeScript**, nuevo, dentro de `packages/agent-engine`, junto al
   actual. Nueve bloques con nombre y tipo, referenciables entre sí: `event`, `condition`,
   `derivation`, `agent`, `action`, `flow`, `policy`, `command`, `decision`.
2. **Reemplaza, no convive**: al final del plan el engine actual se retira del runner, y el motor de
   pulse-flow corre sobre éste. Mientras tanto, la config de producción corre sin tocarse por un
   adaptador que lee el formato viejo.
3. **No se cambia de lenguaje.** El engine espera modelos y GitHub, no gasta CPU; las acciones de un
   deploy son TS dentro de su config; el contrato con la web es Zod. La periferia (`packages/github`,
   `local`, `providers`, `slack`, `shared`, `telemetry`) se reusa sin cambios.
4. **Incremental, con red de seguridad.** El orden es el del PRD §6: catálogo de eventos con schema y
   validación de los `when` al cargar; condiciones con nombre y árbol; políticas con nombre; core
   nuevo con salidas como eventos y `outcomes`; derivaciones en config; pulse-flow. El replay de los
   eventos guardados contra los dos engines, con diff vacío de despachos, es la condición para el
   cambio en producción.

## Reglas que fija esta decisión

- Las salidas de un agente son eventos `agent.<id>.<salida>`; `failed` e `interrupted` los decide el
  engine. Agotar `maxRuns` es de la pipeline, no del agente: `pipeline.<id>.exhausted`. Lo que el flujo que lanzó al agente atiende en `outcomes` no lo atiende el
  `default` de la salida; `outcomes.<x>: end` reclama sin hacer nada.
- El resultado de una acción no es un evento: vive en `steps.<id>`. Si algo más debe reaccionar,
  `emit` explícito.
- Un enriquecedor es código con schema de salida; una regla sobre él es YAML. Un evento nuevo de
  negocio no exige código en el runner.
- Todo lo que puede repetirse tiene nombre; todo lo que tiene nombre tiene tipo y se referencia.

## Alternativas descartadas

- **Refactor en el lugar** del engine actual: cada paso rompe la config de producción y los tests
  actuales son la especificación de comportamientos (pausas, interrupciones, retenidos) que hay que
  conservar, no código que convenga mutar.
- **Reescritura en Go o Rust**: sin cuello de CPU que lo justifique y con la periferia y el contrato
  web en TypeScript, duplicaría la periferia sin ganar nada medible.
- **Dos motores con el mismo formato de archivo** (ia-flow y pulse-flow): es la situación que se
  quiere dejar atrás.

## Consecuencias

- Meses con dos formas conviviendo en el runner (vieja por adaptador, nueva). El riesgo se acota con
  el replay y con migrar un módulo del intake a la vez.
- pulse-term pierde un motor sin LLM y sin runtime externo; cómo corre pulse-flow sobre el engine
  queda abierto en el PRD §5 y se resuelve cuando el engine ya corra la config de producción.
- La web gana un grafo de referencias validado que puede dibujar; `flow` sigue siendo la unidad de
  lectura.
