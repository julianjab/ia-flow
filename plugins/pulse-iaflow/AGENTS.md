# plugins/pulse-iaflow

El plugin de pulse-term para el runner de ia-flow (SPEC-39 §3 y §6 del diseño de pulse-term). Qué es
y cómo se instala: `README.md`. Habla con el runner sólo por su API HTTP (contrato:
`@ia-flow/shared`) y con pulse-term sólo por el protocolo de pulse-termd y el manifiesto: nada de
este paquete importa el runner ni código de pulse-term.

## Dónde va cada cambio

| Archivo | Qué hay |
| --- | --- |
| `src/model/` | puro: las cards y la pelota (`cards.ts`), los eventos `ia-flow.*` (`events.ts`), el `Snapshot` y el «por qué no corrió» |
| `src/view/` | puro: el JSON del kit de vistas (`runner.ts` la vista, `rows.ts` una card y sus acciones) |
| `src/pulse/` | lo de pulse-termd: las preguntas y qué hacer con cada respuesta (`asks.ts`, puro), cuándo se pregunta un merge (`merge.ts`, puro), el asistente en las preguntas (`assist.ts`, puro: leer lo escrito, contestar una duda y explicar un fallo), la custodia y sus indicadores (`custodia.ts`, puro), el checkout de cada repo para «⤓ Aquí» (`dirs.ts`, puro: `meta.git` de los paneles, `[github] work_dirs` y la confianza de Claude Code), las cards de cada sesión para `session:` (`sessions.ts`, puro), la conexión (`link.ts`) |
| `src/runner/` | la API del runner (`client.ts`), el SSE (`stream.ts`) y los tokens (`token.ts`) |
| `src/bus/` | el diario, los cursores, la cuenta por día de `seen` y los suscriptores de `control.sock` (como pulse-slackd) |
| `src/daemon/` | pulse-iaflowd: arma todo (`daemon.ts`), lee el runner (`reader.ts`), sincroniza pulse-termd (`pulse-sync.ts`), lee cada PR (`prfacts.ts`), corre el asistente (`assistant.ts`: `pulse-agent ask --read-only --json`), guarda y reintenta lo escrito (`reads.ts`), una sola instancia (`lock.ts`), su LaunchAgent (`launchd.ts`: `self enable\|disable`), dónde están `pulse-agent` y `gh` con el `PATH` corto de launchd (`programs.ts`), las carpetas de «⤓ Aquí» con su I/O (`claim-dirs.ts`: `dirs.json`, `~/.claude.json`, `trust`) |
| `src/main.ts` | la CLI (lo que corre pulse-term por la op `run`) |
| `pulse-term-plugin.toml` | el manifiesto: vista, segmentos, `pane_actions`, `[[indicators]]`, `flow_events`, `flow_socket` |

## Reglas

- **Los tokens no salen del proceso**: ni al log (`log.ts` además tapa lo que parezca uno), ni al
  cache, ni a pulse-termd. El del runner, de `IA_FLOW_API_TOKEN` / `~/.config/ia-flow/token` / el
  Llavero; el de GitHub, de `gh auth token` sólo al correr una acción.
- **El merge nunca corre sin confirmación**: en la vista, `confirm` en la acción; en las preguntas, una
  segunda pregunta hasta que pulse-termd anuncie `ask_lane` (`asks.ts`, `planFor`).
- **Lo que decide qué mostrar es puro** (`model/`, `view/`, `pulse/asks.ts`, `pulse/custodia.ts`) y
  se prueba sin red. El I/O vive en `daemon/`, `runner/` y `pulse/link.ts`.
- Una acción de una card sólo sale si el runner la ofrece (`actions` de `/api/tasks`).
- **Un botón no pasa por el asistente**, y corre como mucho una vez: `done` se guarda antes, y `doing` mientras corre.
- **Quien decide la acción no lee nada de otros** (pulse-term/T1479): en `readPrompt` van sólo lo que escribió Julián y
  textos de este plugin, nunca el título, el detalle, una opción del agente, un ref ni lo que el asistente contestó antes. El que
  lee GitHub (`answerPrompt`, `failPrompt`) sólo da texto o propuestas que esperan un toque, con rótulo del plugin.
- **Sin un toque no se mergea, ni se aprueba, ni se publica lo que redactó un modelo.** Al issue va directo sólo el texto
  literal de Julián.
- **Una respuesta no se pierde**: está siempre en `asks.json`, en `reads` (sin leer), `doing` (corre) o `retry` (falta
  preguntar), y pasa de uno a otro sin un `await` en medio. De `retry` sale sólo cuando la pregunta ya existe.
- **Lo pendiente se guarda por `idOf`**, no por la key: la de un merge lleva la fecha de la card, que cambia, y la card
  deja de ser `merge` mientras corre el CI. Sigue viva mientras no cambie de etapa (`parked`), y al volver se rehace sobre
  el PR de ahora (`rebase`).
- **Se cumple sólo lo contestado a lo que se mostró**: con una key ya usada, pulse-termd devuelve la pregunta vieja. En
  `meta.seen` entra lo que se lee y lo que corre: título, detalle, opciones, confirmaciones, `option_actions` y `head`; no
  lo que sólo acompaña (`notes`, `recommended`, `link`, `refs`, `lane`, `close_when`, `detail_data`). Un campo nuevo que cambie qué
  decide o qué corre entra ahí. `sent` son las keys ya mandadas, guardadas antes de mandar: una contestada que no está en
  `sent` no se cumple, porque pudo haber corrido ya.
- **El detalle se arma con `dress`**: si no cabe, corta lo de arriba, nunca un texto que publicaría un botón.
- **El merge corre sobre el commit que se vio** (pulse-term/T1480): `checkMerge` relee el PR justo antes. Cuándo se
  pregunta es `mergeHold`, y lo que falta va a `snap.holds`, que muestra la vista.
- **El daemon corre como LaunchAgent**, con el `PATH` de launchd: un programa nuevo se lanza con `env: process.env`
  (Bun, sin `env`, lo busca en el `PATH` del arranque, sin `gh`). Los tests usan `PULSE_IAFLOW_LAUNCH_AGENTS` y
  `PULSE_IAFLOW_LAUNCHCTL`, nunca los de Julián.
- Los textos de la vista son los de SPEC-39 y Runner.html; no inventar otros.
- La salida de `view` se queda lejos de los 256 KiB de la op `run` (hoy ~11 KB con 5 cards).

## Probar

```bash
bun run test:pulse-iaflow                          # model + daemon (runner falso, pulse-termd propio)
bun test --cwd plugins/pulse-iaflow test/model.test.ts
bun plugins/pulse-iaflow/test/dump-view.ts activas 880   # la vista de ejemplo, para mirarla o validarla
```
