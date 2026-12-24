<!-- GENERADO por scripts/sync-plugin-docs.ts desde .claude/skills/ia-flow-agent-authoring/references/agents.md. No editar: cambiá la fuente y corré `bun run plugin:sync`. -->

# Agentes — campos, actions y salidas

Schema: `AgentDoc` en `packages/agent-engine/definitions/src/schema.ts` (strict: una clave que no
existe rompe la carga). Ejemplos: el `implementer` de
`packages/agent-engine/datasources/yaml/src/tests/fixtures.ts` y los agentes del runner en
`apps/runner-v2/src/capabilities/*.yaml`.

Un archivo por agente, `id` adentro. Un agente global (en `agents/` junto a `runner.yaml`) lo ve
la fuente global; los de un proyecto, su proyecto.

## Prompt

| Campo | Qué |
| --- | --- |
| `systemPrompts` | `[{ text }]` o `[{ id }]`. Un `{ id }` es uno de la fuente (`project.yaml`, con ese `id`) o del catálogo de la config (`systemPrompts` de `runner.yaml`). Lo que un provider exige en todo request (la identidad de Claude Code en `anthropic-api`) no va acá: va en `providers.<id>.systemPrompts`; uno que no existe se omite con un aviso (el agente corre sin él). Van DESPUÉS de los de la fuente, que son el prefijo compartido y cacheable. El método del agente va acá |
| `prompt` | Lo que cambia por corrida: lo que lleva `{{...}}` (ver `variables.md`) |
| `variables` | Constantes del agente: `{{variables.<k>}}` |
| `input` | Lo que recibe cuando lo alcanza una ruta de otro agente: `{{input.<k>}}` |

El `brief` del paso de la pipeline se antepone al `prompt`: ahí va el "por qué corrés ahora".

## Actions

`actions` es la lista cerrada de lo que el agente puede usar como tool (además de las de cierre).
Entrada: `<id>` o `{ action, allowWrite?, with?, options? }`.

- **Catálogo:** `apps/runner-v2/src/actions/builtin/` (`github.ts`, `workspace.ts`, `slack.ts`,
  `project.ts`, …; el índice en `index.ts`) — registra las de `@ia-flow/github-tools`
  (`packages/github/tools/src/actions/`), `@ia-flow/slack-tools` y `@ia-flow/workspace` (`fs_*`,
  `bash_run`, `run_agent`). Las del proyecto:
  `projects/<id>/actions/*.ts` (ej. `issue_body`, `blocked_report`). Confirmá el id antes de usarlo:
  uno inexistente rompe la carga.
- **Escritura:** una action que escribe necesita `allowWrite: true` en su entrada, o
  `allowWrites: true` en el agente (listarla ya es la decisión).
- **`with`** fija campos del input: el modelo no los ve ni los elige.
- **`options`** arma una action a pedido. `bash_run`: `allow`/`deny` (patrones posicionales por
  comando, sin shell), `githubAuth`, `timeout`, `maxTimeout`. `issue_body`: `write`/`check` (qué
  secciones del body puede reescribir o tildar).
- **«Está pensando…» en Slack:** `slack_set_status` como primer paso de una pipeline sobre
  `slack.message` (`with: { channel: '{{channel}}', thread_ts: '{{threadTs}}', message_ts: '{{ts}}',
  status: 'está pensando…' }`). Slack lo saca solo cuando el agente contesta en el hilo; donde se
  termina sin contestar (el `onError`, una salida que no responde) va otra vez con `status: ''`. Si
  Slack no acepta el estado, pone 👀 y la saca `slack_post_message`. Ver `packages/slack/tools/README.md`.
- **Workspace:** `fs_*` y `bash_run` trabajan sobre el worktree de la task (`WORKSPACE_DIR`). Un
  provider CLI (`claude-cli`) tiene además sus tools nativas, que esta lista no controla.
- `mcpServers`: ids del catálogo `mcp` de `runner.yaml` (ver `providers-and-mcp.md`).

## Durante la corrida

| Campo | Qué |
| --- | --- |
| `onStart` | Pasos antes del modelo (sacar labels, `link_branch`). Si tira, el agente no arranca |
| `injects` | `[{ on, when }]`: eventos que se le inyectan mientras corre en vez de esperar. Son TODO el filtro: excluí también lo que publica el engine (`<!-- ia-flow:`) |
| `waits` | `{ on, defaultMinutes?, maxMinutes? }`: habilita `wait_for_event` (pausa a mitad del turno y sigue en la misma conversación) |
| `conversation` | `{ by: slack.thread, ttlDays?, maxTokens?, maxToolResultChars? }`: retoma su conversación en el próximo `slack.message` del mismo hilo (en un privado, sólo quien la abrió). Ver «un agente que retoma su conversación por hilo» en el README del runner |
| `maxConcurrent` | Tope de corridas de este agente entre todas las tasks |
| `when` / `whenText` | Filtro del agente donde sea que corra (el del paso gana) |

## Salidas (`exits`)

El turno termina con UNA de estas tools:

- `submit_<salida>` por cada entrada de `exits` (sin `exits`: `submit_done`). Su input es el
  texto del `report`, los campos propios de la salida (`input`) y el input de los destinos que lo
  aceptan.
- `fail_turn` → la cascada `onError`.
- `yield_turn` (sólo si lo interrumpieron) → la cascada `onInterrupt`.
- `wait_for_event` (sólo con `waits`) → pausa; al volver sigue el mismo turno.

```yaml
exits:
  done:
    description: >-     # texto para el modelo: cuándo elegirla
      Implementaste, validaste y pusheaste.
    default:            # lo que corre si la pipeline no la reclama: acciones, una pausa o `end`
      - { action: publish_branch, with: { required: true } }   # si no publicó, no sigue
      - { action: ensure_pull_request }
      # A esperar el CI en su columna: una pipeline `on: [check_suite, workflow_run,
      # issue.status_changed]` con `when` `item.status eq CI` y `task.ci eq success` (con
      # `ifRunning: wait`) la pasa a Review; el cambio de columna mira si el CI ya terminó.
      - { action: update_issue, with: { status: CI } }
  repo_broken:
    description: El repo base ya estaba roto y creaste el issue del arreglo.
    input:              # campos propios: van en submit_repo_broken y en el evento
      issue: { type: string, description: URL del issue del arreglo }
    default: { action: update_issue, with: { status: Build } }
  doubt:
    description: Falta una decisión de producto.   # sin default: vocabulario, la pipeline la reclama
    input: question     # del runner: `options`, las respuestas posibles
```

| Campo | Qué |
| --- | --- |
| `description` | Cuándo elegirla: lo único que el modelo lee de la salida |
| `default` | Lo que corre si la pipeline no la reclama: pasos (acciones, una `pause`) o `end`. Sin él, la salida es vocabulario y la pipeline tiene que reclamarla en `outcomes` o no carga |
| `input` | Campos propios que entrega (`{ <campo>: { type, description, optional? } }` o un schema del catálogo por nombre). Van en la raíz de `submit_<salida>` y en el `payload` del evento; `report` está reservado. El runner trae `question` (`input: question`): `options`, de 0 a 4 respuestas posibles, para una salida que deja una pregunta (`doubt`); llegan a la bandeja como `agent_options` y se ofrecen como botones |
| `report` | El reporte de cierre sólo para esta salida (`null`: ninguno) |
| `optional` | `true`: el agente la declara, pero sólo la ofrece el paso que la nombra en su `exits` (ver `pipelines.md` § "Las salidas de un paso"). En el resto de las pipelines el modelo no la ve y `outcomes` no la puede reclamar |

Una salida que sólo tiene sentido en una pipeline (el `resolved` de un custodio que sólo
re-chequea una duda) va `optional: true` en el agente, y la pipeline que la quiere la pide en el
`exits` de su paso. Así no hace falta borrarla con `null` en todas las demás. Un agente con todas
sus salidas `optional` sólo corre en un paso que nombre alguna.

`routes` (`<salida>: { when, to, report }`) es la forma vieja de `exits`: sigue cargando igual,
con un aviso en el log; las dos a la vez no cargan. Lo nuevo va en `exits`.

Reglas (detalle en `packages/agent-engine/core/CLAUDE.md` § "Salidas de un agente" y
`packages/agent-engine/definitions/CLAUDE.md`):

- **El agente declara las salidas; la pipeline reclama las que le importan** con
  `outcomes.<agente>.<salida>: pasos | end` (ver `pipelines.md`). Nunca crea salidas. Encadenar
  agentes va en `outcomes`: el `default` de un agente sólo apunta a acciones.
- **Cada salida se publica como evento** `agent.<id>.<salida>` (`payload` = lo que entregó en
  `submit_<salida>`, `summary`, `claimed`), y también `agent.<id>.failed` y
  `agent.<id>.interrupted`. El `default` corre como un flujo implícito que escucha ese evento
  cuando la pipeline no la reclamó; otra pipeline puede reaccionar con `on: [agent.<id>.<salida>]`.
  Un `default` que pausa (`wait-ci`) no puede ser flujo: corre dentro de la ejecución.
- **`report` corre antes que los destinos** (el comentario queda antes de mover la card).
  Defínelo en el agente (`report: { action: post_comment, with: { target: pr-else-issue } }`) o
  `report: null` para no comentar. El proyecto no define `report`.
- **Una `pause` va última** en su lista de destinos y nunca en un `onError`. Siempre con
  `timeout`: sin él, una pausa que no despierta espera para siempre.
- **`onError`** (`{ to, input?, report? }`, mappers por nombre) y **`onInterrupt`** (`{ to }`,
  sus pasos leen `{{steps.interruption.reason}}`, y también `.progress`, `.by`, `.agent`) vienen de `project.yaml` si
  el agente o la pipeline no los pisan.
- **Qué falló, en el `onError`:** sus pasos leen `{{steps.error.step}}` (el paso o el agente),
  `{{steps.error.kind}}` (`agent`, `action`, `group`), `{{steps.error.message}}` (con los
  secretos tapados) y `{{steps.error.pipeline}}`, falle un agente o una acción. Sólo existe
  dentro del `onError`: lo que sigue en el `do` no lo ve. Así un aviso dice
  el motivo: `{ action: post_notice, with: { text: 'Falló {{steps.error.step}}: {{steps.error.message}}' } }`
  (con la acción de aviso que tenga tu config). `error` es un id de paso reservado.
- **Lo que llevaba un agente interrumpido no se pierde.** El aviso le pide publicarlo antes de
  ceder; como red, un agente con worktree pone primero en su `onInterrupt`
  `{ action: publish_branch, with: { wip: true } }`: commitea lo que quedó como
  `wip: interrumpido por <motivo>` y lo pushea (sin force), aunque el agente no haya cedido. Nunca
  tira, y lo que hizo queda en `steps.interruption.progress`: el paso que comenta va después. Un
  `onInterrupt` propio pisa el del proyecto: si lo querés también, repetilo.
- Cada salida tiene que dejar la task fuera del `when` que la disparó (ver `pipelines.md` § Loops).
