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
| `src/pulse/` | lo de pulse-termd: las preguntas y qué hacer con cada respuesta (`asks.ts`, puro), el asistente en las preguntas (`assist.ts`, puro: formular una que no queda clara y leer una respuesta escrita), la custodia y sus indicadores (`custodia.ts`, puro), el checkout de cada repo para «⤓ Aquí» (`dirs.ts`, puro: `meta.git` de los paneles, `[github] work_dirs` y la confianza de Claude Code), las cards de cada sesión para `session:` (`sessions.ts`, puro), la conexión (`link.ts`) |
| `src/runner/` | la API del runner (`client.ts`), el SSE (`stream.ts`) y los tokens (`token.ts`) |
| `src/bus/` | el diario, los cursores, la cuenta por día de `seen` y los suscriptores de `control.sock` (como pulse-slackd) |
| `src/daemon/` | pulse-iaflowd: arma todo (`daemon.ts`), lee el runner (`reader.ts`), sincroniza pulse-termd (`pulse-sync.ts`), corre el asistente (`assistant.ts`: `pulse-agent ask --read-only --json`), una sola instancia (`lock.ts`), su LaunchAgent (`launchd.ts`: `self enable\|disable`), dónde están `pulse-agent` y `gh` con el `PATH` corto de launchd (`programs.ts`), las carpetas de «⤓ Aquí» con su I/O (`claim-dirs.ts`: `dirs.json`, `~/.claude.json`, `trust`) |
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
- **Una respuesta escrita no se pierde** (pulse-term/T1176): la que la pregunta no sabe usar la lee el
  asistente de pulse-term (sin un LLM propio); si está seguro corre lo que pide, si no vuelve a preguntar, y si
  falla vuelve con «Reintentar». Sólo propone acciones que la card ofrece. Se le llama con todo texto libre (también en el PRD y
  la duda: sólo si es claramente para el issue se publica, tal cual; si no, no va a GitHub, T1180) o con una pregunta que dice por qué no queda clara (`unclear`): una clara no gasta asistente.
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
