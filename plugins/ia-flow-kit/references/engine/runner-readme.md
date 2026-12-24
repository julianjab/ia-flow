<!-- GENERADO por scripts/sync-plugin-docs.ts desde apps/runner-v2/README.md. No editar: cambiá la fuente y corré `bun run plugin:sync`. -->

# runner-v2

El runner headless de ia-flow sobre [`@ia-flow/agent-engine`](../../packages/agent-engine/core):
lee `.config/`, registra las actions de cada scope, monta el engine y levanta el servidor de
webhooks. No traduce ni arma eventos: eso lo hacen las pipelines y las actions de `.config/`. Es el `ai-development-flow` de los examples de ia-tools traído acá,
con la definición del pipeline como datos y las ejecuciones en SQLite.

## Cómo funciona

- **La definición es un `runner.yaml`** (`--config <archivo|carpeta>`, `RUNNER_CONFIG`, o `.config/`
  local —no versionada—), en YAML (`@ia-flow/agent-engine-datasource-yaml` la traduce a
  definiciones y `@ia-flow/agent-engine-definitions` las arma)
  (agentes y pipelines del engine), y se recarga en caliente: editar un YAML aplica en el
  próximo evento, sin reiniciar. Una versión inválida se loguea y sigue la última buena.
- **Una pipeline que esperó su turno vuelve a mirar la card antes de correr.** Si la task estaba
  ocupada (`ifRunning: wait`/`interrupt`), al tomar el turno el runner relee la card del board
  (`engine/revalidateTask.ts`: columna, labels, bloqueada, tipo) y el engine vuelve a pasar el
  `when` de la pipeline, el de sus pasos (si ninguno correría, tampoco ella) y la `guard` del
  `emit` que publicó el evento: si lo que hizo la ejecución anterior lo dejó sin efecto, no corre y
  su ejecución cierra `superseded` con el motivo. Una task que ya no está en el board corre con el
  evento original.
- **Las ejecuciones persisten en SQLite** (`bun:sqlite`, `<IA_FLOW_HOME>/runner.sqlite`): una task
  nunca corre dos agentes a la vez, y una pausa —esperar el CI después de abrir el PR— sobrevive
  a un reinicio. Una corrida que el reinicio cortó queda `failed` (`interrupted`) y lo que no
  llegó a leer se vuelve a despachar.

## La config (`--config`)

`--config` (o `RUNNER_CONFIG`) es el `runner.yaml` a correr, o una carpeta (su `runner.yaml`); sus
rutas relativas se resuelven contra la carpeta del archivo. La de un deploy suele vivir en su
propio repo. Para correr en local, un
`runner.local.yaml` junto a ella (gitignoreado) reusa sus agentes, pipelines y repos con las mismas
rutas y cambia lo de la máquina:

```bash
# apps/runner-v2/.env
RUNNER_CONFIG=~/…/claw-agents/agents/ai-development-flow/config/runner.local.yaml
```

y `bun run runner:serve` como siempre.

Un `runner.yaml` no incluye a otro: lo inline (el intake, las capacidades, y del proyecto los
`systemPrompts`, `onError`, `onInterrupt`) va copiado en el `.local`.

`runner.yaml` es el índice: nada se descubre por carpeta, cada cosa se declara. Un archivo por
scope — lo global en `runner.yaml`, lo de un proyecto en su `project.yaml`.

```yaml
# runner.yaml
engine: { … }                       # CÓMO corre: store de ejecuciones, tick, formatMessage, interrupt
sources:                            # QUÉ corre: la composición del runner
  pipelines: [ … ]                  # la fuente global: el intake, inline
  agents: ./agents                  # agentes globales propios (opcional)
  capabilities:                     # opcional: pisar una capacidad del runner con un agente propio
    whenText: { agent: my-classifier }
  actions: ./actions                # actions globales
  projects:
    acme-ai-flow: ./projects/acme-ai-flow/project.yaml   # o el proyecto inline

# projects/acme-ai-flow/project.yaml
board: https://github.com/orgs/acme/projects/119
branchPrefix: ia-flow-local/
systemPrompts: [ … ]                # los defaults de su fuente (antes source.yaml)
onError: { … }                      # qué corre si un paso falla: lee qué y por qué en {{steps.error.*}}
onInterrupt: { … }                  # qué queda si una regla corta a un agente (el comentario)
agents: ./agents
pipelines: ./pipelines
conditions: ./conditions            # condiciones con nombre: `{ ref: <id> }` en un when
policies: ./policies                # políticas con nombre: `policy: <id>` en una pipeline
actions: ./actions
repos: ./repos
```

`agents`, `pipelines`, `conditions`, `policies` y `repos` aceptan, solos o en lista, un directorio (sus `*.yaml` en orden de
nombre), un archivo, un glob en el nombre del archivo (`./pipelines/1*.yaml`) o el documento
inline; `actions` (código) sólo rutas — un directorio toma sus `*.ts` directos (no `_lib/`, ni
tests). Las rutas son relativas al archivo que las declara, y una que no existe rompe el arranque.
Editar `runner.yaml` o un `project.yaml` recarga sus fuentes (agentes y pipelines) sin reiniciar;
lo demás (board, label, actions, repos) se lee al arrancar.

El engine no sabe de proyectos: ve fuentes. El proyecto es una capa del runner que sólo filtra:
al montar un proyecto, el runner le pone `scope.projectId: <id>` a cada una de sus pipelines
(una propiedad más de la definición, `src/engine/withScope.ts`), así sólo corren con los eventos
de ese proyecto —los que publica `resolve_task`—; la global recibe todo. El engine lo arma el
runner desde `engine:` de runner.yaml (`src/engine/mountEngine.ts`).

### El catálogo de repos (`repos/`)

Cada `repos/*.yaml` es un repo del proyecto (`RepoDefSchema` en `src/config/RunnerConfig.ts`):
lo que reconoce el intake (`githubOwner`/`githubRepo`), lo que ven los prompts en
`{{project.repos}}` y, opcional, las notas que todo agente necesita cuando trabaja en él:

```yaml
# repos/subscriptions.yaml
name: subscriptions
description: Monorepo de suscripciones (FastAPI)
githubOwner: acme
githubRepo: subscriptions
prompt: |                     # opcional, markdown
  Tres paquetes con su propio `uv`: core/, app/subscriptions/, app/client-api/.
  Antes de pushear: `uv run ruff format . && uv run ruff check --fix . && make test` en cada uno.
```

Con `prompt`, el runner lo suma **solo** al final del prompt de CUALQUIER agente del proyecto cuya
task vive en ese repo (los de `item.repos`), como una sección `## Notas del repo \`<name>\``, sin
tocar los YAML de los agentes (`src/engine/withRepoPrompts.ts`). Una task con varios repos trae
las notas de cada uno; un repo sin `prompt` no agrega nada, y una task de otro repo no las ve. El
texto ya armado también está en `{{task.repo_prompts}}`: un agente que la nombra en su prompt
decide dónde van, y el runner no la suma otra vez. Va en el prompt del usuario y no en un system
prompt —los system prompts son el prefijo cacheado de cada agente, y un texto por repo partiría
ese cache—, así que llega igual a un host remoto (`remote:*`) y al provider `anthropic-api`. Si
ningún repo del catálogo trae `prompt`, los prompts quedan exactamente como los escribe el YAML.

### Las actions

Las estándar vienen con el runner (`src/actions/builtin/`): las transiciones y tools de GitHub
(`@ia-flow/github-tools`), Slack, el workspace, el intake y el asistente. Una config sólo trae las
suyas: cada `*.ts` que está directo en una carpeta `actions/` exporta por default una definición
(o una lista) y se registra sola en su scope:

```ts
import { defineAction } from '@ia-flow/runner-v2/actions'
export default defineAction({ id: 'resolve_task', create: (ctx) => new ResolveTaskAction(…) })
```

`create` recibe quién la pide (`sourceId`, `agentId`, las `options` del YAML), el proyecto de esa
fuente, todos los proyectos y los servicios que monta el runner (GitHub, workspace, la credencial de git). Una
fuente de proyecto ve primero las suyas y después las globales; la global, sólo las globales. Un
id repetido en el mismo scope rompe el arranque. `defineMapper` registra un mapper de `onError`.

Las actions importan paquetes (`@ia-flow/*`, `zod`) y el contrato del runner; el runner se los
sirve como módulos virtuales (`src/bundle/`), así que la carpeta de la definición puede vivir en
cualquier lado (`--config` o `RUNNER_CONFIG`): en el bundle, en los tests (el tmp del sistema)
y en un deploy.

### Subagentes: un agente llama a otro de la config (`agents:`)

Un agente puede declarar `agents:`: otros agentes de la fuente que llama como tools. Cada entrada es
UNA tool con ese nombre sobre un agente de `agents/` (`ref`). **Del `ref` salen el prompt y las
salidas** (`brief`, `exits`, como un paso); **lo que puede hacer sale de quien lo llama**, y nunca
más. El modelo elige qué pedir, nunca a quién.

```yaml
# agents/asistente.yaml
id: asistente
provider: anthropic-api
mcpServers: [ github-mcp, jira-mcp ]
actions: [ read_board, slack_post_message ]
agents:
  draft_prd:
    ref: refiner
    description: Arma un PRD técnico contra el código de un repo, sin issue
    brief: Sin issue: entregá el PRD en tu resultado.
    withoutActions: [ read_board ]   # actions del asistente que no hereda
    mcp: { jira-mcp: false }         # MCP del asistente que no hereda (sólo quita)
    maxConcurrent: 2       # por ejecución de quien llama
    timeoutMinutes: 20     # pasado, se corta y quien llama sigue
    maxToolRounds: 40      # el tope de vueltas del subagente: su costo
```

**Un agente de otra fuente: `ref: <fuente>/<agente>`.** Sin `/`, el `ref` es un agente de la misma
fuente. Con `/`, es uno de otra fuente de la config: `<fuente>` es el id del proyecto tal como está
en `sources.projects` (o `runner`, la fuente global), y `<agente>` su id en esa fuente. Sirve, por
ejemplo, para un asistente GLOBAL que atiende Slack fuera de toda task y necesita al refiner de un
proyecto: el asistente no puede vivir en el proyecto, porque esa fuente sólo recibe eventos con
`scope.projectId`.

```yaml
# sources.agents de runner.yaml (la fuente global)
id: asistente
agents:
  draft_prd:
    ref: acme-ai-flow/refiner   # el refiner del proyecto acme-ai-flow
    description: Arma un PRD técnico contra el código de un repo del proyecto
```

- Del referido sale lo mismo que con un `ref` local —prompt, `brief`, `exits` y sus `systemPrompts`—,
  **resuelto contra SU fuente**: los `systemPrompts` de su `project.yaml` y sus `{ id }` resuelven
  allá, y su prompt lleva las notas de repo de su proyecto si las tiene. Lo que puede hacer sigue
  saliendo del padre, con las mismas reglas de abajo; tampoco cuentan sus condiciones (`when`,
  `whenText`): un subagente corre porque lo llaman. El repo donde lee sale del catálogo de la
  fuente del **padre** (la global ve los de todos los proyectos).
- Vale de cualquier fuente a cualquier otra: global → proyecto, proyecto → proyecto, proyecto →
  `runner/<agente>`. La otra fuente se lee al armar al padre y sólo sus agentes, así que no importa
  el orden en que se montan, y no hay ciclos (el referido no delega: profundidad 1). Si la otra
  fuente cambia, la del padre se vuelve a armar. Los ámbitos de la App no se pueden nombrar así.
- Al cargar, además: `la fuente "X" no existe — hay: …` y `no hay un agente "Y" en la fuente "X" —
  hay: …`, con el archivo y la entrada del padre (`…/asistente.yaml: agents.draft_prd`). Una
  fuente referida que no carga rompe también la del padre, diciendo por qué.

**Qué hereda el subagente** (fase 1):

- `fs_read`/`fs_list`/`fs_grep` y las `git_*` de lectura (abajo) sobre el directorio de la corrida, las tenga o no el padre;
- **las actions del padre que no escriben** (`sideEffects: none`), menos `withoutActions`;
- **los MCP del padre en su variante de lectura**, menos los que `mcp:` pone en `false`. La variante
  la dice el catálogo de `runner.yaml`, no el agente:

  ```yaml
  mcp:
    - id: github-mcp
      config: { type: http, url: https://api.githubcopilot.com/mcp/, authorizationToken: ${GITHUB_TOKEN} }
      readOnlyAs: github-mcp-readonly   # un subagente cuyo padre declara github-mcp recibe éste
    - id: github-mcp-readonly
      config: { type: http, url: https://api.githubcopilot.com/mcp/readonly, authorizationToken: ${GITHUB_TOKEN} }
      assumeReadOnly: true              # lo hereda tal cual
  ```

  `assumeReadOnly: true` es una **afirmación de quien escribe la config y no filtra nada**: el
  runner no la comprueba. No confundir con `proxy.readOnly`, que sí filtra las tools en cada
  corrida (abajo). Verificala contra el `tools/list` del servidor (todas las tools con
  `readOnlyHint: true`) antes de ponerla. `readOnlyAs` tiene que apuntar a una entrada con
  `assumeReadOnly: true`; si no, no carga.

**Qué NO hereda nunca:** lo que escribe o propone (una action con `sideEffects` distinto de `none`
—`write`, o `propose` como las `assistant_propose_*`, que dejan una card en la bandeja o en el chat
de una persona— o con `allowWrite`), `bash_run` (su `env` trae credenciales y red), `run_agent`, otro subagente
(profundidad 1), un MCP sin marca de lectura, y nada del `ref` (sus actions ni sus MCP). Lo que el
padre tiene y el subagente no recibe se loguea al cargar. Todo depende de que cada action declare
bien su `sideEffects`: las del runner están fijas en un test (`actions/builtin/sideEffects.test.ts`);
la de una config (`actions/*.ts`) la declara quien la escribe, y si no dice nada es `write` (no se
hereda).

**Al cargar** (rompe `mountRunner`, diciendo dónde): el `ref` existe, no es el mismo agente ni
declara sus propios `agents:` (profundidad 1), no hay dos entradas al mismo agente, el nombre es de
tool y no pisa una action, y `withoutActions` y `mcp` nombran actions y MCP **del padre**. En esta
fase el padre tiene que correr con providers del runner (`anthropic-api`): uno en el CLI
(`type: claude-cli`) o en un host remoto (`remote:*`) no puede tener subagentes todavía.
`from: claude` (los `.claude/agents` del repo) tampoco, todavía.

**El subagente corre con el provider del padre**; el del referido se ignora. Dónde lee lo decide
**quién pide**, no la forma del evento:

1. **Una persona por Slack** (un `slack.message`, o un comentario que llegó por un hilo), haya task
   o no. Su usuario tiene que estar en `slack.users`: una persona sin mapear no delega. **No es un
   modo estricto:** el subagente hereda lo que lee el padre (sus actions y MCP de lectura, que
   pueden leer otros repos con la identidad del runner), igual que lo tendría el padre a pedido de
   esa persona. Lo que cambia es dónde lee el disco:
   - El repo (`repo` de la tool) tiene que estar en el catálogo de la fuente, y esa persona tiene
     que poder leerlo (`collaborators/{login}/permission`, de `read` para arriba, con la identidad
     del runner; si GitHub no contesta, no corre).
   - Lee una **copia de solo lectura** de la rama por defecto (`<worktreeBase>/snapshots/<id>`, la
     carpeta 0700), que se suelta siempre. El permiso de la persona se mira para esa copia, no
     para lo que hereda del padre.
2. **Sin persona, dentro de una task** (la pipeline de la task): lee el **worktree de la task**.
   Corre con el evento del padre: sus `{{task.*}}` se rellenan.
3. **Sin persona y sin task**, no corre.

En los dos casos hereda lo mismo (arriba). Siempre sin `onStart`, `injects` ni reportes; todas sus
salidas (también una duda o un prerrequisito) vuelven como resultado, nunca como transiciones.

**El pedido es un dato.** Antes del prompt del referido va un brief: quién lo llamó, dónde lee, y el
pedido entre marcas con un nonce de la corrida, sin caracteres invisibles y con `<`, `>`, `[` y `]`
cambiados por sus parecidos. **El resultado también es un dato** para quien llama: llega como
resultado de una tool, marcado como producido por otro agente que leyó el repo.

**Topes:** en todo el runner (4 a la vez), por ejecución de quien llama (`maxConcurrent`), por
persona o task (2) y por canal (3). Uno de más se rechaza en el acto, sin cola. **El plazo:** al
vencer se le avisa al provider (`signal`: `anthropic-api` corta el pedido en curso desde #537, que
entra antes que esto) y quien llama sigue en el acto, con la copia ya suelta. El lugar en los topes
se sigue contando hasta que la corrida termina de verdad o, como mucho, un minuto más; pasado ese
minuto se libera aunque siga viva, así que **todo provider que corra un subagente tiene que
respetar `ctx.signal`**. Esto se sabe por `Provider.workspace`: un provider nuevo que trae tools
propias tiene que declarar `native`. El tope de gasto de cada llamada es `maxToolRounds`.

La corrida no es una ejecución propia: corre dentro de la tool de quien llama, así que aparece en su
traza y su costo se suma al de su ejecución. Todavía no: el modo asíncrono, `from: claude` y los
padres en el CLI o en un host remoto. Al servir (`--serve`), las copias que dejó un proceso anterior
(un crash a mitad de una corrida) se sueltan y su registro en `.git/worktrees` se poda.

### El board (`board:` de `project.yaml`)

El board de un proyecto es dónde vive el estado de sus tasks —la columna, el tipo, la marca "en
curso"— y cómo se entera el runner de que cambió. Lo elige `project.yaml`; el engine no sabe que
existe (ve `item.status`, `item.labels`… ya armados por el intake), y la bandeja, el intake y las
acciones sólo hablan con la interfaz `Board` (`src/board/`).

| `board:` | Qué es | El estado vive en |
| --- | --- | --- |
| `https://github.com/orgs/<org>/projects/<n>` | Project v2 de una organización | el campo `Status` de la card; GitHub avisa cada cambio (`projects_v2_item` → `issue.status_changed`) |
| `https://github.com/users/<login>/projects/<n>` | Project v2 de una cuenta personal | igual, pero GitHub **no** emite `projects_v2_item` para un Project personal: un cambio de columna no llega, y el token de una GitHub App no ve el Project (hace falta un token de usuario: `gh-cli`) |
| `{ kind: issues }` | los issues de los repos de `repos/` | labels del propio issue (`status:build`) |
| `{ kind: issue-status }` | los issues de los repos de `repos/` (opt-in, public preview de GitHub) | el Status nativo del issue («repository boards»), y un label `status:*` sólo entre columnas que comparten Status |

```yaml
# un board de issues: no hay Project, sirve el token de una GitHub App
board:
  kind: issues
  statuses: [Todo, Refine, Build, Tests, Done]   # obligatorio: las columnas, en orden de avance
  statusPrefix: "status:"                        # opcional (es el default)
repos: ./repos                                   # cada repo con githubOwner y githubRepo
```

Con `kind: issues`:
- **Un issue está en el board por existir**: no hay "agregarlo" (`add_to_project` no hace nada) y el
  intake ya no descarta tasks por "no está en el board".
- **Mover una columna es cambiar un label.** Se agrega el nuevo antes de sacar el viejo, así la card
  nunca queda sin columna; con dos a la vez (un cambio a medias) vale la más avanzada de `statuses`.
  Si sacar el viejo falla se reintenta una vez y, si sigue fallando, se deshace. Por eso `statuses` es
  obligatorio: un label guarda `In Progress` como `status:in-progress`, y sólo la lista sabe cómo se
  escribe y en qué orden va.
  Los demás campos siguen el mismo esquema: `Task Type` = `task-type:<valor>`, la marca `Working` =
  `working:yes`.
- **Un label `status:*` puesto llega como `issue.status_changed`** (con la columna en `to`), igual
  que en un Project v2: las pipelines por columna sirven para los dos. `from` es la columna anterior
  cuando todavía está en el issue (siempre que mueve el runner; si una persona la sacó antes de poner
  la nueva, no se dice). Sacarlo no dispara nada (el
  nuevo llega por su propio webhook). Cualquier otro label sigue siendo `issue.labeled`. Hace falta
  el webhook `issues` en la App o el repo.
- **`item.labels` incluye los labels de campo** (`status:build`, `working:yes`): un `when` sobre
  `item.labels` los ve.
- La web identifica el board como `{ owner, number: 0 }` y su link es la página de issues del
  repo.

#### `kind: issue-status`: la columna en el Status nativo del issue

GitHub tiene un Status nativo por issue («repository boards», **public preview** desde el 23 nov
2026): un conjunto fijo e igual en todos los repos — `Draft`, `Backlog`, `Todo`, `In progress`,
`In review`, `Done`, `Not planned`, `Duplicate`. Este board es **opt-in**: ningún proyecto cambia
si no lo pide, y `kind: issues` sigue igual.

```yaml
board:
  kind: issue-status
  statuses: [Todo, Refine, Build, Review, Done]   # las columnas del proyecto, en orden
  statusMap:                                      # cada columna → su Status nativo
    Todo: Todo
    Refine: In progress
    Build: In progress
    Review: In review
    Done: Done
  statusPrefix: "status:"                         # opcional: el de los labels de columna
repos: ./repos
```

- **Validación**: cada columna de `statuses` tiene su Status en `statusMap`, cada valor es uno de
  los 8 nativos y el mapa no nombra columnas que no están en `statuses`.
- **La columna sale del Status** si ese Status es de una sola columna. Si lo comparten varias
  (Refine y Build → `In progress`), la dice el label de columna de `kind: issues`
  (`status:build`), que tiene que ser de una de ellas; sin él la card queda sin columna (ambigua, y
  se loguea). Un Status que no está en el mapa (`Not planned`): sin columna.
- **Mover**: a una columna de otro Status, `PATCH /repos/{owner}/{repo}/issues/{n}` con
  `{ "status": "<Status>" }`; si la columna comparte Status, antes se pone su label y se sacan los
  otros de columna. Entre columnas del mismo Status, sólo el label (sin `PATCH`). A una columna de
  Status único se sacan los labels de columna que hayan quedado.
- **El cambio de columna llega** por `issues` acción `status_changed` (`status` y
  `changes.status.from`) → `issue.status_changed` con `from`/`to` en columnas, igual que los otros
  boards. A un Status compartido, la columna sale del label que ya tiene el issue. Entre columnas
  del mismo Status GitHub no manda `status_changed`: llega por el `issues.labeled` del label de
  columna, que sólo cuenta si es de una columna que comparte el Status actual del issue (si no, la
  columna la dice el Status y el label no despierta a nadie). En un board `kind: issues`,
  `status_changed` se ignora.
- `blocked`, `Task Type` y la marca Working siguen siendo labels, como en `kind: issues`.
- Los issue fields custom de GitHub no se usan (quedan para más adelante).

### Las pipelines (`pipelines/`)

Una por momento del flujo, no por variante: `refine`, `build-arrival`, `build-reentry`, `review`,
`e2e`, `ci-red`, `pr-changes-requested` y `comment`. Qué agente atiende lo decide el `when` de
cada paso — por tipo de task y por repo (frontend o el resto) —, y `firstMatch: true` corre sólo
el primero que pasa, así que el orden de los pasos es la prioridad. En `comment`, si el comentario
pide un cambio lo decide su `whenText` (la capacidad `whenText`: el agente `text-classifier`, Haiku). Un mismo agente no puede ser dos pasos de una
pipeline: por eso llegada y reentrada a Build, o CI rojo y cambios pedidos, son pipelines aparte.

O, con un intérprete: una pipeline sin agentes escucha lo crudo y emite el pedido de cada agente
con una `reason` (`emit` con `inherit`, `detach` y `guard`, e `ifInjected: skip`), y el consumidor
elige el brief por razón (`briefs` + `briefKey`), un tope por razón (`maxRuns` como lista) y su
cola por razón (`ifQueued` y `supersedes` por filtro). Ver "Un intérprete" en el skill
`ia-flow-agent-authoring` (`references/pipelines.md`).

Al arrancar (y en la API de bloques de la App, como `warning`), el runner avisa de cada `on` que
nadie publica: no está en el catálogo de eventos de una task, no es un webhook crudo (`github.*`,
`slack.*`) ni lo emite un `emit` de la fuente. Casi siempre es un typo; si lo publica una acción
propia, declaralo en `events/`.

### El intake

Un webhook entra al engine tal cual lo mandó GitHub (`github.<evento>`) y lo recibe el intake:
El intake (`intake`, inline en `sources.pipelines` de runner.yaml) es un solo paso, `resolve_task` (`src/intake/`). Es uno
para todos los proyectos: decide de cuál es el evento (el board del item, el catálogo de repos, la
card del issue y el `when` del intake) y, por cada uno, encuentra la task
(el issue detrás de un item del board, el que implementa el PR de un comentario o de un CI), la
lee de GitHub —card, issue, blockers, timeline del issue y del PR, CI— y publica el evento de la
task con su scope. No publica nada para un repo fuera del catálogo, ni para una card de otro
board, ni para una task que no cumple el `when` del intake. El evento lleva `message`, el texto
con el que le llega a un agente que ya corre. `intake-unblock` es el mismo paso con
`unblockDependents: true`.

**Qué tasks toma este runner: `with.when` de `resolve_task`.** Filas como el `when` de una
pipeline (se combinan de izquierda a derecha), contra el evento de la task ya armado (`item.labels`,
`item.status`, `item.type`, `task.*`). Una task que no cumple no publica nada: ni las pipelines, ni
los `injects` de un agente que ya corre, ni una interrupción la ven. Se evalúa antes de proponer la
rama, así una card descartada no llama al `branch-namer`.

```yaml
- id: intake
  on: [ github.projects_v2_item, github.issue_comment, … ]
  do:
    - action: resolve_task
      with:
        when:
          - { field: item.labels, op: notContains, value: blocked }   # producción
          # - { field: item.labels, op: contains, value: blocked }    # un runner local que convive
```

Si `intake-unblock` tiene que respetar la misma regla, se repite en su paso (o con un ancla YAML).

**Slack: qué mensajes toma lo decide la config.** Cada mensaje de un canal donde está el bot llega
como `slack.message` (de otros bots, sólo las respuestas en un hilo; nunca lo del propio bot), con
los hechos para decidir: `isThreadReply`, `author`, `authorIsBot`, `mentionsBot` y, en una
respuesta de hilo, `root` —el mensaje que lo abrió: `fromBot`, `fromSelf` (lo abrió este runner),
`mentionsSelf`, `author` y `text`—. `resolve_task` sólo ubica la task: el issue (`owner/repo#N`) o
la URL del PR del raíz o, fuera de un hilo, del propio mensaje; sin ninguno no hay task. Publica un
`issue_comment` con los mismos hechos en `slack.*` (`slack.isThreadReply`, `slack.authorIsBot`,
`slack.mentionsSelf`, `slack.root.*`). Sin `when`, el intake toma todo mensaje que nombre una task.
`slack.message` está en el catálogo del runner: un campo que no existe en su `when` no carga.
Lo de antes —una persona que contesta en el hilo que abrió un bot— es:

```yaml
- id: intake-slack
  on: [ slack.message ]
  when:
    - { field: isThreadReply, op: eq, value: true }
    - { field: root.fromBot, op: eq, value: true }
    - { field: authorIsBot, op: eq, value: false }
  do:
    - action: resolve_task
```

Y «el hilo lo abrió este runner o lo menciona, y de los bots sólo contesta otro que no sea el que
lo abrió»:

```yaml
  when:
    - { field: isThreadReply, op: eq, value: true }
    - any:
        - { field: root.fromSelf, op: eq, value: true }
        - { field: root.mentionsSelf, op: eq, value: true }
    - any:
        - { field: authorIsBot, op: eq, value: false }
        - all:
            - { field: root.fromSelf, op: eq, value: true }
            - { field: author, op: neq, valueFrom: root.author }
```

**Slack: botones y propuestas que se confirman con un clic (`slack.action`).** Un clic en un
botón (`button`) o un menú (`static_select`) de un mensaje del bot llega como `slack.action`, con
`actionId`, `value`, `element`, `blockId`, `user`, `teamId`, `channel`, `messageTs`, `threadTs`,
`actionTs` e `isDm` (en el catálogo: un `when` con un campo que no existe no carga). Llega una vez
por clic (dedupe por `action_ts`), y si ninguna pipeline escucha `slack.action` se descarta en
silencio. Los eventos se guardan en la base y se ven en la bandeja, así que el evento no lleva
secretos: el `response_url` (de un solo uso) y el `value` de un botón del runner (`action_id`
`ia-flow.*`, que lleva el MAC de una propuesta) quedan en memoria 30 minutos, y el `trigger_id` no
se guarda. Un agente publica botones con `slack_post_message` y
`blocks`, y una pipeline sobre `slack.action` reemplaza ese mensaje con `slack_update_message`
(`onlyOrigin: true`: sólo el del clic). Nunca edita el mensaje de una propuesta: ese lo cambia sólo
el runner, al decidirla. Por ejemplo, elegir una columna:

```yaml
- id: pick-column
  on: [ slack.action ]
  when:
    - { field: actionId, op: eq, value: pick_column }
  do:
    - action: slack_update_message
      with: { channel: '{{channel}}', ts: '{{messageTs}}', text: 'Elegiste {{value}}' }
```

El `value` lo manda quien hizo clic: es un dato, como el texto de un mensaje. Una pipeline que lo
usa para algo más que mostrarlo lo valida como cualquier input.

Las **propuestas del asistente** (`assistant_propose_action`, `assistant_propose_move`,
`assistant_propose_labels`, `assistant_propose_add_to_board`, `assistant_draft_issue`) no se
rechazan cuando el pedido vino de una persona por Slack (un DM, una mención, o un comentario que
llegó por un hilo). El runner las valida como siempre y las guarda en `slack_proposal` (sqlite:
sobreviven a un reinicio). Después las publica en ese hilo con **Confirmar** y **Cancelar**. El
mensaje muestra **todo lo que se ejecuta**. Lo que escribió el modelo se muestra sin formato, a
propósito: va como texto plano, así un `*`, un `` ` `` o un salto de línea no dibujan campos falsos,
y un `<!channel>` o un link no se activan. Muestra el repo, la tarea, la acción, la columna, los labels y
el cuerpo o el comentario completos, partidos en secciones si hace falta. Lo que no entra entero en
un mensaje no se publica: el modelo recibe un error que le dice que la persona la confirme desde la
web. Hay que agregar una pipeline que atienda los clics:

```yaml
- id: slack-proposals
  on: [ slack.action ]
  when:
    - { field: actionId, op: matches, value: '^ia-flow\.proposal\.' }
  do:
    - action: slack_confirm_proposal   # sin input: decide con lo que guardó el runner
```

Qué se revisa en cada clic, en orden (lo primero que falla corta, y nada se ejecuta):

1. El `value` del botón es `<id>.<opción>.<mac>`. El MAC es un HMAC-SHA256 que ata el id y la
   opción al canal, a quien pidió la propuesta, al hash de lo que se ejecuta, al vencimiento y a la
   clave. Se recalcula con los datos de la fila, no con nada del sobre: un `value` armado a mano, uno
   de otra propuesta o uno de una fila que cambió no verifican. La opción tiene que ser una de las
   que guardó la fila, y el `action_id` el de esa opción. El MAC ata el hash, y el hash se recalcula
   con el `payload_json` de la fila: una fila editada en la base no ejecuta con el botón viejo.
2. El clic viene del mensaje original (mismo canal y mismo `ts`). Un mensaje reenviado o copiado no
   sirve.
3. La propuesta no venció (`slack.proposals.ttlMinutes`, 15 por default) y sigue pendiente.
4. Quien hizo clic es del workspace del bot (`teamId` contra `auth.test`: alguien de otro workspace
   en un canal compartido no decide; en Enterprise Grid el `team_id` de una persona puede ser el
   de su workspace y no el del bot, y entonces no puede confirmar) y tiene login de GitHub en
   `slack.users`. Con
   `confirmBy: requester` (el default),
   además es quien la pidió. Con `confirmBy: writer`, puede ser cualquiera con permiso.
5. GitHub dice que ese login puede escribir en el repo (`collaborators/{login}/permission`, con la
   identidad del runner). Si GitHub no contesta o contesta un error, no hay permiso. Quien la pidió
   puede cancelarla sin este paso.
6. `pending → executing` atómico: un doble clic, un reintento de Slack o dos personas a la vez, y
   sólo uno ejecuta. Una fila que quedó en `executing` (un reinicio en medio) no se reintenta a
   propósito: no se sabe si llegó a escribir en GitHub. La persona la pide de nuevo.
7. Se ejecuta por **el mismo camino que la confirmación de la web** (`TaskActions`, `BoardMoves`),
   que revalida la tarea: que la acción aplique ahora y que no haya un agente trabajando. El mensaje
   pierde los botones y dice quién la confirmó y qué pasó, o por qué no se pudo.

A quien no pasa un control le llega un efímero corto, que no muestra la propuesta (puede no ser
suya). Si el bot no puede mandarlo, sale por el `response_url` del clic, sólo si es
`https://hooks.slack.com`. Los clics de más (por persona y por botón, en un minuto) no se procesan
ni se contestan. Cada persona puede tener hasta 5 propuestas pendientes y cada canal hasta 20.

> **La identidad cambia respecto de la web.** En la web, la persona confirma con su token de
> GitHub y lo que se escribe queda a su nombre. Desde Slack el runner no tiene el token de la
> persona: ejecuta con **su propia identidad** (la App o el token del runner) **a nombre de** quien
> hizo clic. El permiso que cuenta es el de ese login. Su login queda en la fila
> (`decided_by`, `decided_slack`), en el log y la traza, y en el mensaje de Slack. El comentario o
> el issue que se escribe lleva al final «Confirmado desde Slack por @login», con el link al mensaje
> donde se confirmó sólo si el repo es privado (el link dice el workspace y el canal). En GitHub, en cambio,
> **el autor visible es el runner**: un movimiento de columna o un cambio de labels aparece como
> hecho por el bot.

La clave de las firmas es `IA_FLOW_SLACK_ACTION_KEY` (32 bytes en base64, `openssl rand -base64
32`). Varias réplicas tienen que compartirla. Sin ella, el runner genera una en
`slack-proposals.key`, junto a la base (`IA_FLOW_HOME`), sólo legible por el dueño (0600), y la
carga recién al publicar la primera propuesta. Si la clave cambia, las propuestas pendientes vencen
y no se ejecutan con la nueva. Ni la clave ni el `response_url` aparecen en un log o un error.

```yaml
# runner.yaml — todo opcional, estos son los defaults
slack:
  users:
    alice: { id: U0ALICE }      # login de GitHub → usuario de Slack (quién hizo clic)
    bob: { id: U0BOB }
  proposals:
    ttlMinutes: 15              # cuánto vale un botón (hasta 1440)
    confirmBy: requester        # o writer: cualquiera con permiso de escritura en el repo
    maxPendingPerUser: 5
    maxPendingPerChannel: 20
```

En la app de Slack: **Interactivity & Shortcuts** prendido. Con Socket Mode no pide Request URL:
los clics llegan por la misma conexión que los mensajes, autenticada con el app token. Scopes del
bot: `chat:write`, que cubre publicar, `chat.update` y los efímeros.

**Slack: un agente que retoma su conversación por hilo (`conversation:`).** Sin esto, cada
`slack.message` es una ejecución nueva y el agente sólo ve lo que su prompt le arme del hilo. Con
`conversation:` en el agente, el próximo mensaje del mismo hilo sigue la conversación guardada: lo
que leyó con sus tools, lo que mostró, lo que la persona confirmó. Va en el **agente** y no en el
paso de la pipeline porque es su historial: la arman su prompt y sus tools, y se guarda por agente
(dos agentes en el mismo hilo tienen dos conversaciones). Un agente que corre por otro evento (un
webhook de GitHub) no la usa.

```yaml
# projects/acme/agents/helper.yaml
id: helper
provider: anthropic-api
prompt: |
  Sos el asistente de acme en Slack. <@{{author}}> escribió: {{text}}
conversation:
  by: slack.thread          # la clave: canal + threadTs (o el ts del raíz si no hay hilo)
  ttlDays: 7                # sin actividad, vence y se borra (default 7, hasta 90)
  maxTokens: 40000          # tope de lo guardado, estimado (default 40000)
  maxToolResultChars: 2000  # cada resultado de tool, recortado (default 2000)
injects:                    # opcional: lo que llega mientras corre
  - { on: [slack.message] }
```

- **La clave es el hilo**: `threadKey` del evento (`<canal>:<ts del raíz>`). El `slack.message`
  trae además `channelType` (`im`, `mpim`, `group`, `channel`, si Slack lo manda) e `isPrivate`.
- **Quién la retoma.** En un DM, un DM de grupo o un canal privado (`isPrivate`), sólo quien la
  abrió: otra persona en ese hilo arranca una conversación aparte, sin ver la anterior (y la suya la
  retoma ella después). En un canal público, cualquiera que escriba en el hilo: la persona eligió
  hablar en público, así que la conversación es del hilo. El turno retomado empieza siempre con
  quién escribe y qué («Mensaje de <@U…> en el hilo: …»), seguido del prompt de este turno rendido
  como siempre.
- **Cómo se sabe si el canal es privado**, sin llamar a Slack si se puede: el `channel_type` del
  evento (lo trae todo `message`); lo aprendido de un evento anterior del mismo canal; el prefijo
  del id (`D…` DM, `G…` privado o DM de grupo viejo; un `C…` no dice nada, los privados nuevos
  también son `C…`). Sólo un `app_mention` (no trae `channel_type`) en un `C…` que el runner no vio
  pregunta `conversations.info`, una vez por canal por hora (scopes `channels:read`,
  `groups:read`). Si no se puede saber, es **privado**: el error cierra.
- **Guardar.** Al terminar bien (eligió una salida), en `agent_conversation` del sqlite del runner:
  sobrevive a un reinicio. Una corrida que falla, se corta, cede o pausa no guarda: queda la anterior.
- **Qué se guarda** (`anthropic-api`): la conversación en texto. Cada llamada a una tool queda como
  «[Llamaste a la tool `x` con …]» y su resultado recortado a `maxToolResultChars`; el `thinking` no
  se guarda. Así, si cambia el prompt, el modelo, las tools o los MCP del agente, lo guardado sigue
  sirviendo: una tool que ya no existe queda como texto. Por encima de `maxTokens` se cortan los
  mensajes más viejos y quedan los últimos (el primero que queda lo avisa). **Todavía no** se
  compacta (resumir lo viejo con el modelo). Un provider que no sabe guardar (`claude-cli`,
  `remote:*`) corre como siempre, de cero.
- **Una corrida a la vez por conversación.** Si llega otro mensaje mientras corre: con `injects`
  de `slack.message`, se le inyecta **sólo si es del mismo hilo** y, en un privado, de la misma
  persona (el resto sigue su camino como cualquier evento). Sin `injects`, o si no se inyecta, la
  segunda corrida espera a que la primera suelte la conversación y retoma lo que dejó guardado.
  Nunca dos escriben la misma: si la espera pasa de 15 minutos (una corrida colgada), arranca de
  cero y no guarda.
- **Traza.** Cada ejecución sigue siendo propia; la que retoma deja `conversation.resumed` con
  `ia.conversation.id` y `ia.conversation.turns`, y un log «retomó la conversación X con N turnos».
- **Privacidad.** Lo guardado es lo que el agente ya vio. Vence a los `ttlDays` sin actividad (no
  se devuelve y la poda de la base la borra).

**Qué cards muestra la bandeja: el `when` del proyecto** (`project.yaml`). Las mismas filas, sólo
sobre la card (`item.labels`, `item.status`, `item.type`, `item.repos`, `item.blocked`); sin él,
todas las cards del board. Es independiente del intake: cada uno filtra lo suyo.

```yaml
# project.yaml
when:
  - { field: item.labels, op: contains, value: blocked }
```

Lo que el YAML nombra (del runner, salvo las marcadas como del proyecto):

| Nombre | Qué es |
| --- | --- |
| `update_issue`, `post_comment` | transiciones del board y el comentario de cierre (firmado por el agente) |
| `post_notice` | un comentario sin firma de agente: el aviso del `onInterrupt` del proyecto (quién paró y en qué quedó) |
| `react_to_comment`, `review_pull_request`, `pr_checks`, `create_github_issue`, … | las tools de GitHub del proyecto |
| `publish_branch` | paso de pipeline: publica los commits locales del worktree de la corrida que el agente no pudo pushear (sin force, nunca un commit `WIP autosalvage`). Por default lo que no publicó lo dice y la ruta sigue (así va en un `onError`); con `with: { required: true }` (la salida `done` de un implementer) tira si no publicó, y lo que seguía —abrir el PR, esperar su CI, mover la card— no corre: el error va al `onError`. Con `with: { wip: true }` (el `onInterrupt` de un agente con worktree) antes commitea lo que quedó sin commitear como `wip: interrumpido por <motivo>`; nunca tira, y lo que hizo se suma a `steps.interruption.progress`. Una corrida en un host remoto que cede su turno hace lo mismo al cerrar, sin el motivo |
| `approve_pull_request`, `request_changes_pull_request`, `dismiss_pull_request_approval` | pasos de pipeline (no tools del modelo): el veredicto formal de la App fijado al commit que vio el gate —APPROVE (no aprueba si el PR avanzó) o REQUEST_CHANGES, `with.body`; un PR de la propia App se informa sin tirar— y el retiro de esos veredictos (marca `<!-- ia-flow:approval -->`) al empezar otra revisión |
| `git_log`, `git_show`, `git_diff`, `git_blame`, `git_ls_files` | git de solo lectura sobre el worktree de la task (sin `options`): revs `HEAD`, `origin/<rama>` o un hash, rutas literales; lee objetos, nunca el worktree ni el índice. Ver `@ia-flow/workspace` |
| `fs_read`, `fs_list`, `fs_grep`, `fs_write`, `fs_edit`, `bash_run` | disco sobre el worktree de la task; `bash_run` con `options` (`allow`, `deny`, `githubAuth`, `timeout`, `maxTimeout`, `maxMemoryMb`, `env`: las vars del entorno del runner que reciben sus comandos además de PATH/HOME/…, por nombre exacto) |
| `issue_body` | del proyecto: las tools del body del issue que el agente puede tocar (`options: { write, check }`) |
| `blockedReport` | del proyecto: el reporte de una corrida que falló (el `onError` del proyecto) |
| `resolve_task` | el intake: de un webhook crudo al evento de su task (`unblockDependents` para el unblock; `notifyParent`, `notifyParentOfStatus`, `notifyParentOfLabels` para avisarle a la épica) |
| `link_branch`, `ensure_pull_request`, `retarget_pr` | la rama de la task (apilada con `task.stack`), su PR, y el PR apilado que pasa a la base de su prerrequisito mergeado (`issue.base_merged`) |

### El intake de la App (`app:`)

Con `app:` en runner.yaml, los ámbitos de una instalación (un repo o un Project, `src/app/`) no
traen intake propio: sus webhooks entran por el de la fuente global. Ese intake tiene que escuchar
todo lo que un ámbito necesita —las columnas de un board por labels (`issues`) y las de un Project
(`projects_v2_item`), los comentarios, los PRs, los reviews y el CI—, aunque hoy no haya ningún
ámbito `project` prendido: uno se prende en caliente desde la web, sin reiniciar.

```yaml
# runner.yaml
app:
  templates: [desarrollo]
sources:
  pipelines:
    - id: intake
      on:
        - github.issues
        - github.issue_comment
        - github.pull_request
        - github.pull_request_review
        - github.check_suite
        - github.workflow_run
        - github.projects_v2_item
      do:
        - action: resolve_task
```

Al arrancar, el runner suma el `on:` de las pipelines de `sources.pipelines` con un paso
`resolve_task` y, si falta alguno de esos tipos, lo avisa (en `warnings` y en el log) nombrando
los que faltan y qué agregar al `on:`. No falla: sin el tipo, sólo esos eventos no llegan (sin
`github.projects_v2_item`, un ámbito `project` no ve los cambios de columna). Sin `app:`, no se
revisa nada.

### El runner propio de una instalación (B7)

Una instalación puede correr su flujo en un runner suyo en vez del compartido. El compartido
(la App, con su clave) lo registra —`PUT /api/app/installations/:i/runner { url }`, un admin de
la instalación— y le da un **secreto de registro**, una sola vez (registrar de nuevo lo rota).
Desde ahí, los webhooks de esa instalación no corren en el compartido: se reenvían firmados a
`<url>/api/app/forwarded`.

El compartido guarda ese secreto **cifrado** (AES-256-GCM, atado a la fila de su instalación) con
una clave que no vive en la base:

```bash
IA_FLOW_APP_SECRETS_KEY=…            # 32 bytes en base64 (openssl rand -base64 32): cifra y descifra
IA_FLOW_APP_SECRETS_KEY_PREVIOUS=…   # sólo al rotar: la clave anterior, que sólo descifra
```

Sin la clave, el compartido no registra runners propios (`PUT …/runner` responde 503), y si la
base ya tiene algún secreto, no arranca. Al arrancar, lo que esté en claro (de antes de cifrar) o
con la clave anterior se recifra con la actual, en una transacción, y se avisa cuántos. Rotar es
arrancar una vez con la nueva en `IA_FLOW_APP_SECRETS_KEY` y la vieja en `…_PREVIOUS`; después, la
vieja se saca.

El propio **no tiene la clave de la App**. Para escribir en GitHub le pide al compartido el token
de SU instalación (el broker): `POST <compartido>/api/app/installations/:i/runner/token`, firmado
con el secreto de registro —HMAC-SHA256 de
`${ts}.${nonce}.POST /api/app/installations/<i>/runner/token.${cuerpo}` en
`x-ia-flow-runner-signature`, con `ts` (segundos unix) en `x-ia-flow-runner-timestamp` y un nonce
aleatorio por pedido en `x-ia-flow-runner-nonce`—. El compartido responde `{ token, expires_at }`
sólo para la instalación registrada con ese secreto (cualquier otra cosa, un `ts` fuera de ±5 min,
sin nonce o con un nonce ya usado, es 401; si el compartido no es una App, 503). Los nonces vistos
viven en memoria: si el compartido se reinicia, un pedido capturado podría repetirse una vez
dentro de su ventana. El
token es el de GitHub (dura 1 h); el propio lo cachea y lo renueva cuando le quedan menos de 5
min, al pedirlo. Nunca va a un log. Cada instalación tiene un cupo de 20 pedidos autenticados por
minuto (ventana deslizante, en memoria): por encima, 429 con `code: rate_limited` y en cuántos
segundos reintentar. Los pedidos sin el secreto no gastan el cupo, así nadie de afuera puede dejar
sin token al runner legítimo.

Se configura con tres datos:

```yaml
# runner.yaml del runner propio
app:
  templates: [desarrollo]
  ownInstallation: 42                           # la instalación que atiende (GET /api/app/info)
  sharedRunnerUrl: https://ia-flow.example.com  # el compartido que lo registró (https)
```

```bash
IA_FLOW_APP_FORWARD_SECRET=…   # el secreto que devolvió el registro: verifica los reenvíos y firma el pedido del token
```

Con los tres, la identidad de GitHub del runner es el broker sola (`auto→broker`: después de la App
con PEM y antes de `GITHUB_TOKEN`/`gh`), o forzada con `IA_FLOW_GITHUB_AUTH_MODE=broker`. Sus
ámbitos de esa instalación actúan con ese token. `sharedRunnerUrl` exige `https`; para un par en
una máquina de desarrollo, `IA_FLOW_APP_ALLOW_LOOPBACK_RUNNERS=1` acepta `http://127.0.0.1` o
`localhost` (en los dos runners).

## Correr

Los paquetes del engine (`@ia-flow/agent-engine`, `@ia-flow/github-*`, `@ia-flow/workspace`, …)
son workspaces de este repo, source-only: se consumen con `workspace:*` y no hay nada que
compilar ni linkear.

```bash
bun install                                       # desde la raíz del repo

cd apps/runner-v2
bun run start                                     # verifica GitHub, carga y valida la definición
bun run src/main.ts --event github.issue_comment ./delivery.json   # un webhook crudo, por el intake
bun run src/main.ts --replay-pr acme/subscriptions#45           # un PR real, como `opened`
bun run src/main.ts --issue acme/subscriptions#1625 --status Review    # su card "llegó" a Review
bun run src/main.ts --issue acme/subscriptions#1625 --label e2e-test   # "le pusieron" el label
bun run src/main.ts --replay-events ./copia-runner.sqlite --since 2026-12-01T00:00:00Z  # en seco
IA_FLOW_WEBHOOK_SECRET=... bun run serve         # servidor de webhooks
bun run host:serve                               # corre agentes para un runner con su provider (se suscribe),
                                                 # con su propio .env.host (ver .env.host.example)
bun test
bun run typecheck
```

Bun carga el `.env` del directorio desde el que corre (gitignoreado). `.env.example` las trae
todas, comentadas: copialo a `.env`. Las principales:

| Variable | Para qué |
| --- | --- |
| `IA_FLOW_GITHUB_APP_PRIVATE_KEY_PATH` | pisa `github.privateKeyPath` de `runner.yaml` (ahí, relativa al archivo): el PEM de la GitHub App |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | el provider `anthropic-api` (con `providers.anthropic-api.baseUrl` en `runner.yaml`, va a ese origen —un gateway propio— en vez de la API de Anthropic; la key es la que pide ese gateway) |
| `IA_FLOW_WEBHOOK_SECRET` | el HMAC de los webhooks (sin él, todo POST responde 503) |
| `FIGMA_MCP_TOKEN` | el token del MCP de Figma (`runner.yaml` lo nombra como `${FIGMA_MCP_TOKEN}`) |
| `RUNNER_CONFIG` | el `runner.yaml` a correr, o su carpeta (default: `.config`, local y no versionada; alias `RUNNER_CONFIG_DIR`) |
| `IA_FLOW_HOME` | el estado de esta máquina, fuera del repo: `runner.sqlite`, `workspaces/`, `memory.json` (default: `~/.local/state/ia-flow/runner`) |
| `IA_FLOW_TEMPLATES_DIR` | sólo con `app:`: la carpeta de plantillas a usar en vez de las que trae el runner (default: `apps/runner-v2/templates/` desde el repo; en el bundle, las embebidas en `<IA_FLOW_HOME>/templates/<hash>/`) |
| `WORKSPACE_DIR` | dónde van clones y worktrees (default: `<IA_FLOW_HOME>/workspaces`; con `--host`, `<IA_FLOW_HOME>/host-workspaces`) |
| `IA_FLOW_GIT_AUTHOR_NAME`, `IA_FLOW_GIT_AUTHOR_EMAIL`, `IA_FLOW_GIT_SIGNING_KEY` | con quién commitean los agentes en los clones de esta máquina (runner o host) y la llave SSH con que firman: ver [La identidad de los commits](#la-identidad-de-los-commits-y-su-firma) |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | trazas y logs por OTLP — `bun run otel` levanta el Grafana local con los dashboards ([otel/](otel/README.md)) |
| `LOG_LEVEL` | nivel mínimo de los logs (pisa `settings.telemetry.logLevel` de `runner.yaml`): `debug`, `info` (default), `warn`, `error`. En `debug` el provider `anthropic-api` vuelca cada request y respuesta de la API, con las credenciales tapadas |
| `CLAUDE_CODE_OAUTH_TOKEN` | la credencial del provider `claude-cli` (el CLI `claude`) |
| `SLACK_BOT_TOKEN` | las actions de Slack y `request_slack_review` |
| `MEMORY_MCP_URL` | el MCP de memoria (`runner.yaml` lo nombra como `${MEMORY_MCP_URL}`) |
| `IA_FLOW_HOST_TOKEN` | el token de hosts: el runner lo exige a los que se suscriben, y el host lo presenta |
| `IA_FLOW_HOST_NAME`, `IA_FLOW_HOST_RUNNER_URL` | `--host`: pisan `host.name` y `host.runner` |
| `IA_FLOW_HOST_GITHUB_TOKEN` | `--host` con `host.auth: github`: un token de GitHub de quien presta la máquina, sólo para esto (nunca cae en `GITHUB_TOKEN`). Clásico, con `read:user` y `read:org` y nada más: el runner rechaza uno con más scopes o que no los declara |
| `IA_FLOW_API_TOKEN` | el token de la API de la web (`x-ia-flow-token`); sin él, la API responde 503 |
| `IA_FLOW_GITHUB_CLIENT_ID` | (o `github.clientId`) el client id del login de cada persona en la web (device flow). De una GitHub App: el token actúa donde la App está instalada. De una OAuth App (con «Enable Device Flow»): actúa en todo lo que la persona ve, en cualquier cuenta |
| `IA_FLOW_GITHUB_SCOPES` | (o `github.scopes`) sólo con una OAuth App: los scopes del login, p. ej. `repo project read:org` (`project` para mover cards del board; `repo` para issues y PRs privados). Una GitHub App los ignora |
| `IA_FLOW_APP_CLIENT_ID`, `IA_FLOW_APP_CLIENT_SECRET` | sólo con `app:` en runner.yaml: el OAuth de personas de la App (`POST /api/app/auth/token`). Sin los dos, `GET /api/app/info` dice `login_available: false` y el canje responde 503 |
| `IA_FLOW_APP_SLUG` | el slug de la GitHub App: va en `/api/app/info` y deja en `/api/app/installations` sólo las de esta App |

### La identidad de los commits y su firma

Los agentes commitean en los clones del workspace de la máquina donde corren: el runner, o el host
(`--host`) que tomó la corrida. Cada clone lleva su `user.name`/`user.email` y, si hay llave, la
firma, en su `.git/config` (los worktrees la heredan). Se reconcilian en cada uso del clone, no sólo
al clonar: cambiar las variables y reiniciar alcanza, sin re-clonar.

| Variable | Qué |
| --- | --- |
| `IA_FLOW_GIT_AUTHOR_NAME` | `user.name` (default `ia-tools-bot`) |
| `IA_FLOW_GIT_AUTHOR_EMAIL` | `user.email` (default `bot@ia-tools.local`, que no es de ninguna cuenta) |
| `IA_FLOW_GIT_SIGNING_KEY` | path a una llave SSH **privada sin passphrase** (`~` vale): prende `gpg.format=ssh`, `user.signingkey` y `commit.gpgsign`. Si el archivo no está, commitea sin firmar (con un warn) en vez de romper cada `git commit` |

Sin ninguna, todo queda como antes —identidad por defecto, sin llave propia— y el arranque lo dice
(`[workspace] git: …`). Un repo con «Require signed commits» (roomie: `staging`) rechaza esos commits.

**Para que GitHub los dé por _Verified_** la firma tiene que ser de una llave registrada como
**Signing key** en una cuenta, y `IA_FLOW_GIT_AUTHOR_EMAIL` un email **verificado de esa misma
cuenta**. Con la cuenta del bot (`ai-agents-acme`):

```bash
ssh-keygen -t ed25519 -N '' -C 'ia-flow <host>' -f id_ed25519_signing
# GitHub, logueado como ai-agents-acme → Settings → SSH and GPG keys → New SSH key →
# Key type: «Signing Key», pegando id_ed25519_signing.pub
# (o: gh ssh-key add id_ed25519_signing.pub --type signing, con un token de esa cuenta
#  con el scope admin:ssh_signing_key)
```

y en la máquina: la privada montada (p. ej. un Secret en `/secrets/git-signing/id_ed25519`, modo
`0400`), `IA_FLOW_GIT_SIGNING_KEY` apuntando ahí, `IA_FLOW_GIT_AUTHOR_NAME=ai-agents-acme` e
`IA_FLOW_GIT_AUTHOR_EMAIL=ai-agents@acme.dev`. Una llave por máquina: se revoca sola, sin tocar las
demás. Ojo: el código del PR corre con el mismo uid y puede leerla (como el PEM de la App).
git firma con `ssh-keygen` (git ≥ 2.34 y `openssh-client` en la imagen: la del e2e-host lo trae;
una `-slim` con `--no-install-recommends git`, no).

**GPG** no pasa por estas variables: lo pone la config **global** de git de la máquina (el
entrypoint del pod importa `GPG_PRIVATE_KEY` y prende `commit.gpgsign`), y el workspace no la pisa
mientras `IA_FLOW_GIT_SIGNING_KEY` esté vacía. Lo que sí pisa es la identidad: sin
`IA_FLOW_GIT_AUTHOR_EMAIL` igual al email de la llave GPG, el commit sale firmado pero _Unverified_.
Es lo que usa un deploy en un pod con la key del bot montada como secreto: ahí sólo van las dos
`IA_FLOW_GIT_AUTHOR_*`.

## La bandeja, el asistente y lo que pasó (`--serve`)

En el mismo puerto que los webhooks, `--serve` expone la API de la web (contrato:
`packages/shared/src/inbox.ts`). Todo pide `IA_FLOW_API_TOKEN` en `x-ia-flow-token` (o
`Authorization: Bearer`, o `?token=` para el stream) y responde CORS al origen que pregunte.

| Ruta | Qué |
| --- | --- |
| `GET /api/runner` | quién es (el selector de servidores de la web lo reconoce por acá) |
| `GET /api/inbox?project=` | la bandeja: **te necesita**, **falló**, **corriendo**, **en cola** (`inbox/classify.ts`) |
| `GET /api/tasks/:owner/:repo/:n` | una tarea: sus ejecuciones, los eventos con qué decidió cada pipeline, y la traza |
| `GET /api/explain?ref=&event=` | "¿por qué corrió / no corrió?": el mismo plan del engine, en seco |
| `GET /api/config` | la config cargada, en corto |
| `GET /api/stream` | SSE: qué cambió (una tarea, una traza, un evento) |
| `POST /api/tasks/:owner/:repo/:n/actions` | mergear, aprobar el PRD, devolver, contestar y destrabar, relanzar, reintentar, re-ejecutar el review (simula que la card llegó a Review), pedir que pare — con el token de GitHub de quien lo hace (`x-github-token`): el movimiento queda a su nombre |
| `POST /api/tasks/:owner/:repo/:n/status` | mover la card a otra columna (`{ status }`) con el token de quien la mueve, como moverla en GitHub: el webhook arranca el pipeline de esa columna. No con un agente corriendo en ella |
| `POST /api/tasks/:owner/:repo/:n/labels` | poner y sacar labels del issue de la card (`{ add?, remove? }`, al menos uno) con el token de quien lo pide y su permiso de escritura en el repo; sacar `blocked` destraba la tarea. Con un agente corriendo también |
| `POST /api/board/items` | sumar al board un issue abierto que no está (`{ issue, project_id?, status? }`, sin `status` entra en Todo), con el token de quien lo agrega |
| `POST /api/auth/github/device` (+ `/poll`) | el login de GitHub de la web (device flow de la App); el runner no guarda el token |
| `POST /api/assistant` | el asistente (SSE): la capacidad `assistant` (ver abajo). Con `x-github-token`, el intercambio se guarda a nombre de ese login |
| `GET /api/assistant/conversations?scope=` | las conversaciones guardadas de quien pide (`x-github-token`), del contexto `scope` (un `AssistantScope` en JSON) |
| `GET` / `DELETE /api/assistant/conversations/:id` | una conversación guardada (sus tareas, como están ahora en la bandeja) / borrarla. La de otro login no existe: 404 |

**Lo que pasó queda en SQLite**, en el mismo archivo que las ejecuciones (`engine.executions.path`):
`event_log` (cada evento, qué decidió cada pipeline y por qué) y `execution_trace` (cada span y
log de cada ejecución, en el momento: tools, mensajes del modelo con sus tokens, hooks del CLI,
lo que vuelve de un host remoto). Es lo mismo que sale por OTLP, emitido una sola vez: la
telemetría se registra siempre y OTLP es un destino más cuando hay endpoint. Se borra lo que tiene
más de `inbox.retentionDays` (la traza, si se configura, con `inbox.traceRetentionDays`: es el
grueso de la base). La poda corre en segundo plano, recién con el servidor escuchando (30 s después
de arrancar y cada hora), por lotes de transacciones cortas: nunca demora el arranque ni frena un
webhook. Borrar no achica el archivo (SQLite reusa el espacio); recuperarlo es un `VACUUM` a mano,
con el runner parado.

```yaml
# runner.yaml — todo opcional, estos son los defaults
inbox:
  labels: { blocked: blocked, reviewed: reviewed }
  statuses: { refine: Refine, refined: Refined, build: Build, review: Review }
  staleHours: 24        # "sin movimiento"
  retentionDays: 14
  # traceRetentionDays: 3   # la traza (execution_trace) con su propio corte; sin esto, retentionDays
  # skippedPayloadDays: 7   # el payload de un evento skipped/ignored (lo leen sólo los replays); sin esto, retentionDays
  conversationRetentionDays: 90   # una conversación del asistente sin tocar
  commentExcerpt: 140   # cuánto de un comentario queda en el resumen del evento
  mergeMethod: squash
```

**Una task tomada por una sesión local** (`inbox.labels.local`, p. ej. `aiflow-local`; sin default:
apagado). La pone `board.py claim` del plugin ai-development-flow y el `when` del intake la excluye
(`{ field: item.labels, op: notContains, value: aiflow-local }`, como `blocked`). Con el setting,
además: al llegar el `issues.labeled` con ese label el runner corta lo que tenía vivo en la task
(la ejecución que corre cede sin aplicar salidas, una pausada —`wait-ci`— cierra `superseded` y no
vence, las corridas en cola no arrancan); la bandeja la muestra como `run/local` sin acciones y no
la relanza (`relaunch`, `retry`, `rerun_*`); y al sacar el label no re-entrega los comentarios
retenidos (`replayHeld`): los atendió la sesión local. Lo que corta depende del webhook: si se
perdió, el intake igual descarta los eventos nuevos.

```yaml
inbox:
  labels: { local: aiflow-local }
```

**Cada ejecución trae su costo estimado** (`cost` en `GET /api/tasks/…`, y el total de la tarea en
`assistant_get_task` como `cost_usd`): los tokens de cada span `chat <modelo>` de su traza
(entrada, salida, lectura y escritura de caché) por el precio de ese modelo. Es una **estimación**
con precios de lista, no una factura. Lo que corre con un provider de suscripción (`claude-cli`,
`claude-tmux`) no se cobra por token: no suma y queda marcado `subscription`. Un modelo sin precio
deja la ejecución sin `usd` y lo nombra en `unpriced_models`. El runner trae los precios de lista
de la API de Anthropic para los modelos Claude actuales (`src/inbox/pricing.ts`); `pricing:` los
pisa o suma otros, en USD por millón de tokens (un id con fecha, `claude-x-20260901`, usa el de
`claude-x`; Bedrock y Vertex cobran distinto y sus ids no matchean):

```yaml
# runner.yaml — opcional; sólo lo que cambia o falta
pricing:
  claude-opus-5-5: { input: 4, output: 20, cacheRead: 0.2 }   # cacheRead: 0.1× input si falta
  mi-modelo: { input: 1, output: 5, cacheWrite: 1.25 }        # cacheWrite: 1.25× input si falta
```

**`GET /api/config` dice qué tiene cada agente**: el modelo de cada provider candidato (su
`providerConfig.model`, o el default del provider en `providers:`), sus MCP por id —con
`mounted: false` el que nombra y no quedó montado en este runner—, sus tools y su prompt (los system
prompts ya resueltos y la plantilla del turno, recortados a 1500 caracteres con su largo completo).
Nada de URLs, headers ni tokens. `assistant_get_config` con `agent_id` trae ese agente con el prompt
completo.

**El asistente es un agente más**, el de la capacidad `assistant`, y viene con el runner
(`src/capabilities/assistant.yaml`): su prompt describe las tools del runner y lo que pinta la web,
así que cambia con ellos, en este repo. Sus tools son `src/actions/builtin/assistant.ts` (las `assistant_*`: bandeja,
tarea, "¿por qué?", traza, config, eventos, estado, y las que proponen y no ejecutan:
`assistant_propose_action`, y `assistant_propose_move` / `_add_to_board` / `_labels` para el board,
que la persona confirma contra `…/status`, `/api/board/items` y `…/labels`). Cada pregunta abre una sesión con su contexto —todo el runner, un proyecto o una tarea—
que esas tools respetan (`src/assistant/AssistantSession.ts`). La respuesta es la que el agente
entrega en `submit_done` (`answer`, obligatoria), junto con las tareas de las que habla (`tasks`), que
la web muestra como cards. Lee GitHub con `github-mcp-readonly` si el deploy lo declara en su `mcp`;
si no, corre sin él.

**El asistente puede tener varios agentes**: cada capacidad `assistant.<id>` es otro, con el mismo
contrato, y la web deja elegir con cuál hablar (`GET /api/runner` → `assistant_agents`; el pedido
lleva `agent`). Su entrada en `sources.capabilities` lleva además `label` y `description` para el
selector, que el runner saca antes de dársela al engine. Una conversación es de un contexto y de un
agente. El runner trae uno solo, `assistant`: un deploy suma otros con sus propios agentes.

**Las mejoras del proceso las propone el mismo asistente**: busca la causa en ejecuciones, trazas y
config y propone la mejora (`assistant_add_improvement`). Una de `engine` o `config` sin `repo` va al
de `retrospective.repos`. La que pide una persona en el chat no se guarda: sale como la card de un
issue propuesto en la conversación y, si la confirma, el issue se abre con SU token
(`POST /api/issues`). La de una pipeline (la retrospectiva, o una con `based_on` que sale de otra
card) queda como card de la bandeja: al abrirla, la persona elige la columna en que entra, si su repo
tiene board: el de un proyecto del runner, o uno que lleva OTRO runner por labels, declarado en
`inbox.issueBoards` (`{ julianjab/ia-flow: { Todo: status:todo, Refine: status:refine } }`: el issue
se abre con el label de la columna; uno abierto desde el chat entra en la primera). Desde ahí, el
refiner y el implementer de ese board lo leen contra el código y abren el PR.

**Crear la base de una tarea desde un texto**: al asistente de siempre se le pasa una idea, un pedido
o un bug y, con `assistant_draft_issue`, propone el issue ordenado (contexto, qué se necesita, lo que
se sabe, preguntas abiertas; sin el PRD, que es del refiner) en un repo del catálogo del proyecto
(`repos` de `project.yaml`, que la bandeja publica en `projects[].repos`). Al confirmarlo,
`POST /api/issues` con `board: { project_id, status }` lo abre y lo suma al board en esa columna
(Todo por defecto; Refine arranca el refiner). Si sumarlo falla, el issue queda abierto igual y la
respuesta dice por qué (`board_error`): un error no hace reintentar y duplicar el issue.

**La retrospectiva viene con el runner** (`src/capabilities/retrospective.{ts,yaml}`): una pipeline
de la fuente global que escucha el `pull_request` de una tarea cuando queda mergeado
(`action: closed`, `pr.merged: true`) y corre el agente `retrospective`. Ese agente lee la tarea con
las mismas tools del asistente —ejecuciones, trazas, eventos, "¿por qué?", config—, aunque su issue
ya se haya cerrado, y con `propose_improvement` deja cada mejora **pendiente en la bandeja**
(`improvement_proposal`, en la misma base). No crea nada: en la web una persona la abre como issue
con SU token de GitHub (`POST /api/improvements/:id/open`) o la descarta (`…/dismiss`); `GET
/api/improvements?status=` las lista y el stream avisa con `{ type: 'improvements' }`.

Cada mejora tiene un destino, y el repo lo pone el runner, no el modelo: `docs` (la documentación
del repo de la tarea), `config` (la config del deploy) y `engine` (ia-flow). Las propuestas
necesitan la bandeja (`--serve`): en un `--event` suelto sus tools fallan y el agente cierra sin
proponer. Una tarea que quedó `blocked` no llega
(el `when` del intake la descarta).

```yaml
# runner.yaml — todo opcional, estos son los defaults
retrospective:
  enabled: true                      # false la apaga (la pipeline y su agente)
  repos:
    engine: julianjab/ia-flow
    # config: acme/claw-agents    # sin esto, no propone cambios a la config
```

Un deploy que quiere otro agente la apaga y declara su propia pipeline, con otro id.

```yaml
sources:
  capabilities:
    assistant.costos: { agent: costos, label: Costos, description: Qué gastó cada agente }
```

**Las capacidades vienen con el runner** (`src/capabilities/`): `assistant`, `whenText`
(`text-classifier`), `fileFocus` (`file-focus`) y `branchName` (`branch-namer`), cada una con su
agente embebido en el runner (y en el bundle). Un deploy no declara nada para tenerlas; para cambiar
una, la pisa en `sources.capabilities` con un agente propio en `sources.agents` —con otro id: un
agente propio con el id de uno del runner rompe el arranque—.

**Los system prompts compartidos los define la config**, en `systemPrompts` de `runner.yaml`
(`[{ id: reglas, text: … }]`): cualquier agente los nombra por id en vez de copiarlos
(`systemPrompts: [{ id: reglas }, { text: … }]`). Un `{ id }` se resuelve contra los
`systemPrompts` de la fuente del agente (con ese `id`) o contra este catálogo; uno que no existe se
omite con un aviso al cargar (como un MCP que no está) y el agente corre sin ese bloque.

**Lo que un provider exige en todo request va en el provider**, no en los agentes: los
`systemPrompts` de `providers.anthropic-api` van antes de los de cada agente que corre ahí —las
capacidades del runner incluidas—, y no llegan a los que corren en otro provider (el CLI ya trae
su identidad):

```yaml
providers:
  anthropic-api:
    systemPrompts: ["You are Claude Code, Anthropic's official CLI for Claude."]
```

El `providerConfig.systemPrompts` de un agente los reemplaza enteros.

**Las conversaciones se guardan por login de GitHub** (`assistant_conversation` y
`assistant_message`, en la misma base): sólo cuando quien pregunta tiene sesión, cada una de UN
contexto, y cada login ve y borra sólo las suyas. Sin sesión el chat funciona igual, pero no queda.
La pregunta y su respuesta se guardan juntas y sólo si hubo respuesta.

### Las acciones de una tarea (`taskActions:` de `project.yaml`)

Lo que una persona puede pedirle a una tarea desde la bandeja o el asistente: cada acción es una
**cadena de actions del catálogo** —las mismas que usa un pipeline— con una guarda de cuándo
aplica. Se corren con el token de la persona que las pide (queda a su nombre y con sus permisos),
fuera de los pipelines: un rechazo no pasa por `onError`, así que no deja la tarea `blocked`.

```yaml
taskActions:
  answer_and_unblock:
    label: Responder y destrabar            # el botón
    available:                              # cuándo se ofrece: filas como el `when` de un pipeline
      - { field: run.exit, op: in, value: [ doubt, prerequisite ] }   #   sobre `item.*` (la card)
      - { field: run.failure_by, op: eq, value: agent, logic: or }    #   y `run.*` (su última corrida:
      - { field: item.labels, op: contains, value: blocked, logic: and } # exit, status, failure_by, agent)
    input: { comment: required }            # lo que pide a la persona (hoy, un comentario)
    confirm: ¿Publicar tu respuesta y devolverla a su etapa?
    steps:                                  # en orden; `when` por paso es opcional
      - { action: post_user_comment, with: { body: '{{input.comment}}' } }
      - { action: update_issue, with: { removeLabels: [ blocked ] } }
      - { action: update_issue, with: { status: '{{task.resume_stage}}' } }
```

- **Mandan sobre las del runner.** Una acción declarada con el mismo id que una de las del runner
  (`merge`, `approve_prd`, `answer_and_unblock`…) la reemplaza, y su `available` decide cuándo se
  ofrece. Las que un proyecto no declara siguen como antes: sin `taskActions`, nada cambia.
- **El `with` de un paso** se resuelve contra `input.comment`, `task.resume_stage` (la columna de la
  ejecución que falló), `item.*`, `run.*` y `actor` (el login).
- **El orden de los pasos es parte del diseño: no hay rollback.** Si un paso falla se corta y el
  error dice cuántos ya corrieron. En el ejemplo, el comentario va primero (el intake descarta los
  eventos de un issue `blocked`, así no dispara además el pipeline de comentarios), después se quita
  `blocked` y por último se mueve la columna: `update_issue` cambia la columna **antes** que los
  labels, así que en un solo paso el evento llegaría todavía `blocked` y el pipeline de la etapa lo
  ignoraría.
- **`task.resume_stage` sin etapa conocida** rechaza la acción (409) antes de tocar nada.
- **Un typo rompe el arranque**: cada `action:` tiene que estar registrada (`post_user_comment`,
  `update_issue`, las del proyecto…). Validalo con `bun run runner`.
- **Acciones del runner para los pasos**: `post_user_comment` (comentar a nombre de la persona),
  `check_pr_mergeable` y `merge_pr` (el PR de la tarea, de `pr.number`; un PR que no se puede
  mergear rechaza con 409 y no toca nada), `redispatch_task`, `rerun_review`, `stop_agent` y
  `reset_runs` (le piden al runner volver a despachar el último evento, volver a correr el review,
  pedirle al agente que pare o poner en cero los `maxRuns` de la task — lo que una persona usa al
  destrabarla; sólo con `--serve`).
- **Qué miran `available`, `when` y `with`** —los mismos hechos que publica `GET /api/tasks`—:
  `item.*` (`status`, `labels`, `type`, `repos`, `blocked`), `run.*` (la última corrida cerrada:
  `exit`, `status`, `failure_by`, `agent`, `summary`), `live.*` (la corrida viva: `status`,
  `agent`, `pause_id`, `ci`), `queue.waiting`, `task.*` (`idle_hours`, `waiting_hours`, `unlocks`,
  `blocked_by`) y `pr.number`. **Cada guarda dice por sí sola cuándo aplica**, también que no haya
  una corrida viva (`live.status notExists`): el runner no filtra después.
- **`GET /api/tasks`** publica, por cada card abierta del board —también Backlog y Todo—, esos
  hechos sin clasificar, qué acciones aplican ahora y la capacidad del runner (`running`,
  `waiting`, `paused`, `max_concurrent`, `free`). Qué es una decisión, en qué orden va y cómo se
  llama lo decide el dashboard de quien mira (la web); un runner sin web publica lo mismo.
  `GET /api/inbox` (ya clasificado) queda para el asistente y para clientes viejos.
- La web y el asistente leen el nombre, el campo de comentario y la confirmación de lo que el
  runner ofrece (`action_defs` de cada tarea); no los repiten.
- `add_to_project` y `mark_blocked_by` siguen escribiendo con la identidad del runner: sólo lo que
  pasa por el cliente de GitHub y el board (`update_issue`, `post_user_comment`) va a nombre de la
  persona.

## Providers en otra máquina (`--host` y `remote:*`)

Un runner puede correr un agente en OTRA máquina —una con el stack de los repos, más RAM, otra
red—: el host se suscribe al runner y pide tareas; el runner le entrega cada corrida y espera su
resultado. Es el `agent-host` de v1 sobre el engine nuevo, en
[`@ia-flow/provider-remote`](../../packages/providers/remote) (ahí, el detalle).

**El host** es este mismo runner con `--host` (`bun run host:serve`, con su `.env.host`) y su propia
`.config`. No despacha nada: monta su identidad de GitHub (para clonar), su workspace
(`WORKSPACE_DIR`) y **su provider** — ni engine, ni fuentes, ni base de ejecuciones, ni servidor.
Todas las conexiones salen de él: no necesita URL pública.

**Corre cada tarea con su provider, como el runner corre el suyo:** `host.provider` es un id de los
`providers:` de SU runner.yaml (`anthropic-api`, o una entrada `type: claude-cli`), armado con el
mismo código que el runner, y cada tarea es un `provider.run(ctx)` sobre el worktree de esta
máquina. El runner no sabe ni le importa con qué corre.

```yaml
# runner.yaml de la máquina que presta
github: { … }                              # para clonar
providers:
  claude-tmux: { type: claude-cli, mode: tmux, timeoutMinutes: 120 }
  anthropic-api: { model: claude-sonnet-5 }   # o con la Messages API
host:
  name: julian-laptop                      # → remote:julian-laptop (env: IA_FLOW_HOST_NAME)
  runner: https://ia-flow.example.com      # la base del runner (env: IA_FLOW_HOST_RUNNER_URL)
  provider: claude-tmux                    # con cuál corre; default: la única entrada claude-cli
  maxConcurrent: 1
  accepts:                                 # qué toma: como el `when` de las pipelines
    - { field: repo, op: in, value: [ subscriptions, eks ] }
    - { field: agentId, op: neq, value: reviewer }
```

**Que la máquina no se ahogue (`host.pauseWhen`).** Un host toma trabajo mientras tenga lugar
(`maxConcurrent`), aunque la máquina esté ocupada con otra cosa. Con `pauseWhen`, deja de aceptar
trabajo nuevo mientras esté cargada:

```yaml
# runner.yaml de la máquina que presta
host:
  pauseWhen:
    loadPerCpu: 0.8          # la carga del último minuto, dividida por las CPUs
    freeMemoryMb: 4096       # la memoria disponible (la que el sistema da sin swap)
    resumeAfterSeconds: 120  # cuánto tiene que sostenerse por debajo para volver (default 120)
```

- **Lo anuncia en sus stats** (`availability: { accepting, reason }`), cada 10 s mientras tenga
  `pauseWhen`. El runner lo trata como al tope: la corrida pasa al siguiente candidato y el motivo
  queda en el selector («`remote:<name>` en pausa: carga 1.40 por CPU > 0.8»).
- **Sólo frena trabajo nuevo.** Lo que ya corre en esa máquina sigue y entrega su resultado.
- **Histéresis:** vuelve recién cuando la carga baja al 80 % del umbral y la memoria sube al 120 %,
  y se sostiene `resumeAfterSeconds`. Un pico en medio reinicia la cuenta.
- **La memoria disponible** se lee del cgroup en un contenedor con tope, de `MemAvailable` en
  Linux y de `/usr/bin/vm_stat` en macOS, por ruta absoluta y sin bloquear (libres, inactivas,
  especulativas y purgables). Si no se puede leer, no pausa por memoria: `os.freemem()` no sirve de
  respaldo, porque en macOS no cuenta la caché y dejaría al host en pausa siempre.
- **El motivo llega saneado** al runner, sin saltos de línea ni caracteres de control y con a lo
  sumo 200 caracteres: un host no puede inyectar líneas en su log.
- **La calcula el proceso del host** con lo que lee del sistema: no hay un archivo que un agente
  pueda escribir. Un host que no manda `availability` (uno anterior), o que manda algo que no
  cumple el contrato, acepta como siempre. Sin `pauseWhen`, nada cambia.

**El runner** no declara hosts: con `IA_FLOW_HOST_TOKEN` en su ambiente (el mismo que presenta el
host), `--serve` monta la API de hosts en el puerto de los webhooks (`/v1/hosts/*`, `/v1/runs/*`) y
cada host que se suscribe aparece como `remote:<name>`. Los agentes lo nombran, o usan el comodín:

```yaml
providers:
  - id: remote:*            # cualquier host suscrito que lo acepte, en orden de suscripción
    config: { model: opus }
  - id: claude-tmux         # el respaldo si no hay ninguno (sin respaldo, espera a que llegue uno)
```

**Hosts con identidad de GitHub.** El token compartido sirve para máquinas propias, como un pod o
tu laptop. Para que cada persona de un equipo preste su máquina sin repartir ese secreto, el
runner puede aceptar hosts que se presentan con **su propio token de GitHub**:

```yaml
# runner.yaml del runner
hosts:
  github:
    orgs: [ acme ]              # basta con ser miembro activo de una
    teams: [ acme/devs ]        # opcional: org/slug; con orgs y teams hacen falta las dos
    deny: [ mallory ]           # no entran aunque sean de la org
    namePrefix: dev-            # obligatorio: el host de alice se llama dev-alice → remote:dev-alice
    ttlSeconds: 300             # cuánto vale una verificación (tope: 5 min)

# runner.yaml del host de alice
host:
  name: dev-alice
  runner: https://ia-flow.example.com
  auth: github                  # IA_FLOW_HOST_GITHUB_TOKEN
```

- **El nombre queda amarrado al login.** Con su identidad, alice sólo puede suscribirse como
  `<namePrefix>alice`. El login se compara en minúsculas, como lo trata GitHub. `namePrefix` es
  obligatorio y no vacío: los hosts de personas viven en un espacio de nombres aparte, así que el
  login `ci` nunca puede tomar el host `ci` del token compartido, ni siquiera si ese pod se cayó.
  Al revés tampoco: con `hosts.github`, el token compartido no puede suscribir un nombre que empiece
  con el prefijo (`dev-pod` lo pisaría el login `pod`). Un nombre ya
  suscrito por otro dueño (otra persona, o un host del token compartido) responde `409`: nadie
  toma las tareas de otro host. El token compartido sigue funcionando igual, y sin `hosts.github`
  nada cambia.
- **Cada request se revalida.** `subscribe`, `poll` y `stats` verifican la identidad
  (`GET /user` más la membresía) con un cache de a lo sumo `ttlSeconds`. Si a la persona la sacan
  de la org o la ponen en `deny`, su host se cae en el siguiente poll, a más tardar al vencer el
  cache. Sus corridas en curso terminan como perdidas y el engine las retoma con otro candidato.
  Sólo saca un host lo que GitHub dice de ese mismo login: un token basura no saca a nadie. Un
  rechazo se recuerda 60 s, para no gastar el límite de GitHub de la IP del runner.
- **Falla cerrado.** Si el cache venció y GitHub no responde (responde 5xx, un 403 o 429 por
  límite, o un 200 que no es JSON), la API contesta `503` y no reusa una verificación vieja. El host
  no se cae por eso: si GitHub no vuelve, lo saca el lease.
- **El token sólo se usa para preguntarle a GitHub quién es.** No se guarda (el cache es por su
  hash), no se reenvía y no aparece en respuestas ni logs. Tiene que ser un token clásico con
  `read:user` y `read:org` y **nada más** (`X-OAuth-Scopes`). Se rechaza uno con `repo` u otro
  scope, y uno que no declara sus scopes, como un fine-grained o el de una App, porque no hay cómo
  saber qué puede. El host clona y pushea con sus propias credenciales (`github:` de su runner.yaml),
  no con este token.
- **Telemetría.** Una persona sólo exporta si tiene un host suscrito, con un tope de 120 exports
  por minuto. Cada export queda anotado con su dueño (`ia.host.owner`, que pisa lo que traiga el
  host). Los hosts del token compartido exportan como siempre: sin tope y sin anotación.
- **Ningún secreto de MCP llega al host.** A un host con identidad, la tarea le lleva los MCP del
  agente sólo por id (`{ type: http, proxied: true }`), sin token ni URL. El host les habla por el
  proxy de la corrida (`/v1/runs/<run>/mcp/<id>`, en `endpoints.mcp`), y el runner reenvía con su
  propia credencial. `/mcp-token` no le da nada. Un host del token compartido recibe la tarea como
  siempre.
  - **A quién sirve:** el proxy sólo atiende a quien recibió la corrida. Además del token de la
    ruta, pide la **sesión** de ese host con el runner (`Authorization: Bearer <sesión>`), que siga
    suscrito con ella, y sólo para los MCP del agente. El token de GitHub del host no se usa acá:
    no llega a la config de MCP del agente. Cualquier otra cosa (otra sesión, otra corrida, un id
    que el agente no declara) es `404`. Si el nombre cambió de dueño entre armar la tarea y
    entregarla, la tarea no se entrega. La sesión que valía al entregarla sigue valiendo para esa
    corrida aunque el host se vuelva a suscribir (y reciba otra) mientras corre.
  - **Lo que esto no cubre:** el token de corrida (en la URL) y la sesión (en el header) viajan
    juntos en la config de MCP del agente del host. Un agente con prompt injection puede usar el
    proxy, con la política de cada MCP, hasta que cierre la corrida o el host. Es el mismo alcance
    que tenía con el token de GitHub del host, pero dicho: el proxy acota qué MCP y qué tools, no
    quién dentro del host las llama.
  - **El token de corrida:** el hub lo busca por su hash y no lo loguea. Muere al cerrar la
    corrida, y con él los streams que tenía abiertos.
  - **Qué reenvía:** al MCP sólo le llegan los headers del protocolo (`accept`, `content-type`,
    `mcp-protocol-version`, `last-event-id`) más la credencial del runner. Un `mcp-session-id`
    pasa sólo si el MCP lo emitió en esa misma corrida. No van la credencial del host, cookies ni
    hop-by-hop, y el proxy no sigue redirecciones.
  - **El cuerpo:** se reenvía el JSON-RPC **ya parseado y vuelto a serializar**, nunca el crudo, así
    que lo que se filtra es exactamente lo que llega. Un POST que no es JSON-RPC es `400`. En los
    niveles que el proxy interpreta sólo valen las claves conocidas, escritas tal cual: en el
    mensaje, `jsonrpc`, `id`, `method`, `params`, `result` y `error`; en los `params` de un
    `tools/call`, `name`, `arguments` y `_meta`. Cualquier otra es `400`. Un servidor que pliega
    claves (el `encoding/json` de Go: `paramſ` ≡ `params`, `K` ≡ `k`, `NAME` ≡ `name`) no encuentra
    ahí otra cosa que lo que filtró el proxy. Lo de adentro de `arguments` es de la tool y pasa tal
    cual.
  - **Topes:** cuerpo de 5 MB, 30 s hasta los headers del MCP y 8 streams abiertos por corrida.
  - **Log:** sólo el id, los métodos JSON-RPC, el status y la duración. Nunca headers ni cuerpos.
- **Qué tools de un MCP puede llamar un host** (`proxy` en la entrada de `mcp`):

  ```yaml
  mcp:
    - id: ci
      config: { type: http, url: https://mcp.example.com/ci, authorizationToken: ${CI_TOKEN} }
      proxy:
        allowTools: [ get_job_logs, list_runs ]   # sólo éstas, por nombre
        readOnly: true                            # y sólo las que su tools/list marca readOnlyHint
  ```

  Las dos fallan cerrado. Con política, pasa esto:
  - el ciclo de vida, las tools y los listados (`initialize`, `ping`, `tools/list`, `tools/call`,
    `resources/list`, `resources/templates/list`, `prompts/list`);
  - toda notificación del cliente (`notifications/*`, sin `id`);
  - las respuestas del host a pedidos del servidor (roots, sampling, elicitation), porque
    bloquearlas colgaría la sesión y no ejecutan nada en el servidor.

  Lo que lee o ejecuta fuera de las tools no pasa: `resources/read`, `prompts/get`, `completion/*`,
  `tasks/*` y cualquier método nuevo. Un `tools/call` (también dentro de un
  batch) a una tool fuera de la lista se rechaza con un error JSON-RPC por request, y el batch
  entero no pasa. Con `readOnly`, una tool
  que el `tools/list` de esa corrida no marcó (o un `tools/list` que falló) no pasa. Como
  `readOnlyHint` lo declara el propio servidor, `allowTools` es la garantía. Con política, un cuerpo
  que no es JSON-RPC legible se rechaza.

**Un host con la Messages API** (`host.provider: anthropic-api`). El `providerConfig` que un agente
declara para `remote:*` suele estar escrito para el CLI. El host lo traduce así antes de correr:

| Viene | Qué hace el host |
| --- | --- |
| `model: opus`, `sonnet` (un alias del CLI) | Lo traduce al id con `providers.anthropic-api.modelAliases` (defaults: `opus` → `claude-opus-5-5`, `sonnet` → `claude-sonnet-5-5`). Un alias que no está hace fallar la corrida, y el error dice cuáles hay |
| `model: claude-…` | Pasa tal cual |
| `mode`, `surface`, `env`, `timeoutMinutes`, `maxStopNudges` | Los descarta: sólo cambian cómo se lanza el CLI. Una línea de log nombra las claves, nunca los valores de `env` |
| `args`, `disallowedTools` con algo | La corrida falla: cambian lo que el agente puede hacer, y la Messages API no lo puede cumplir (sus tools son las que manda el runner) |

Lo que el agente pisa del host (`maxTokens`, `maxToolRounds`, `effort`, `model`…) lo paga la cuenta
de quien presta la máquina. Con `agentLimits`, el host le pone topes: lo que se pasa hace fallar la
corrida. Sin `agentLimits`, el agente pisa clave por clave, como siempre. Descartar `env` puede
perder un tope que el agente pusiera ahí (`CLAUDE_CODE_MAX_OUTPUT_TOKENS`); `agentLimits` es el lugar
para tenerlo. Los `systemPrompts` del agente se **suman** a los del host, después de ellos, y no los
reemplazan.

- **`max.maxTokens` es el tope real.** Con él, el host fuerza `bumpMaxTokensOnTruncation: false`. Si
  no, ante una respuesta cortada el provider reintenta con el doble, hasta 128k.
- **`allow` es lo que cierra el resto.** Sin `allow`, un agente todavía puede traer `resumeMessages`
  (una conversación arbitraria, que se paga como tokens de entrada), `mcpTransport`, `clearToolUses`
  o `stream`. Para el host de una persona, poné `allow` con las claves que de verdad usan los agentes.

```yaml
# runner.yaml del host
providers:
  anthropic-api:
    modelAliases: { haiku: claude-haiku-5-5 }   # se suma a los defaults (o los pisa)
    agentLimits:
      allow: [ model, effort, maxTokens, maxToolRounds, systemPrompts ]   # lo que un agente puede pedir
      models: [ claude-sonnet-5-5, claude-opus-5-5 ]                       # ya traducidos
      effort: [ low, medium, high ]
      max: { maxTokens: 32000, maxToolRounds: 200, thinkingBudgetTokens: 16000 }
host:
  provider: anthropic-api
```

La credencial va en el ambiente del proceso del host (`CLAUDE_CODE_OAUTH_TOKEN` o `ANTHROPIC_API_KEY`),
nunca en el `runner.yaml`. La lee el provider; los procesos que corre el agente no la heredan.

**Las credenciales del host no llegan al agente.** El `claude` que lanza un provider `claude-cli`
no recibe `ANTHROPIC_API_KEY`, ninguna `IA_FLOW_HOST_*` ni ninguna `IA_FLOW_*` con
TOKEN/SECRET/KEY/PASSWORD/PEM en el nombre. Las mismas tampoco llegan a lo que el CLI corre.
- **En tmux:** la sesión hereda el ambiente del servidor tmux, así que esas variables se sacan con
  `unset` dentro del comando de la sesión. Primero en `/bin/sh` y después en el shell de login de la
  persona. Sólo pasan nombres: ningún valor va por la línea de comandos.
- **En un host:** `--host` las borra de su propio ambiente apenas las lee.
- **En `bash_run`:** usa su lista mínima y no deja pedirlas por `passEnv`.

Esto acota, pero **no aísla**:
- **Mismo usuario.** El agente corre con el mismo usuario que el host, así que todavía puede leer el
  ambiente de un proceso padre: `/proc/<pid>/environ` en Linux, `ps eww` en macOS, o la memoria del
  proceso. Borrarlas del ambiente del host achica esa ventana a lo que tarda en arrancar.
- **Archivos de inicio del shell.** Un token exportado en `~/.zshenv`, `~/.zshrc`, `~/.bashrc` o
  `~/.profile` se recarga en cada shell que abre el agente, y ningún `unset` previo lo evita.
- **Es una lista de negación.** Un secreto con otro nombre (sin el prefijo `IA_FLOW_`, o los headers
  de `OTEL_EXPORTER_OTLP_HEADERS`) se hereda.

Quien presta su máquina: **no exportes credenciales en los archivos de inicio del shell**. Guardá el
token del host en el llavero del sistema y que lo lea sólo el proceso del host. Si querés aislarlo de
verdad, corré el host con otro usuario o en un sandbox.


**Qué corre dónde.** La tarea es el `ProviderRunContext` del agente en JSON: prompt, system
prompts, variables, `providerConfig`, los MCP externos (con su credencial resuelta), la conversación
a retomar y el evento (de él sale el worktree). Las tools se parten en dos:

- **Las del engine** (`submit_*`, `post_comment`, GitHub…) se quedan en el runner: el provider del
  host las llama por `POST /v1/runs/<token>/tools`, y cada una es un span del agente acá.
- **Las de workspace** (`fs_*`, `bash_run`, `workspace_reset`) viajan con su origen (la acción y sus
  `options` del YAML) y el host las rearma sobre SU worktree — si su provider las usa (la Messages
  API). El CLI trae las suyas (`Bash`, `Read`, `Edit`) y no las recibe. `run_agent` no corre en un
  host.

La bandeja (`/inbox`), la conversación en curso (`/conversation`, para retomarla si algo se corta) y
el texto en vivo (`/text`) van por la corrida; el resultado del provider vuelve tal cual por
`/result`. Lo de adentro del provider —la sesión del CLI, sus hooks, su transcripción, el loop de la
API— pasa todo en el host y se ve en la traza por su telemetría (abajo). Un solo checkout, el del
host: el `git push` sale con las credenciales de esa máquina, y el commit con su identidad y su
llave (`IA_FLOW_GIT_*` del host, ver [La identidad de los commits](#la-identidad-de-los-commits-y-su-firma)). Un miembro de un grupo `parallel`
lleva su carril en la tarea (`lane`), así que en el host también trabaja en su propio worktree
(`<worktree>--<carril>`). Si el runner da la corrida por terminada (venció, se perdió), se la saca
al host en el poll y el provider se corta (`ProviderRunContext.signal`).

**El worktree de una corrida en el host vive lo que vive la corrida.** El contrato con el agente: si
termina bien, deja todo en el remoto (commiteado y pusheado); el siguiente agente arranca de ahí,
en éste u otro host. El host sabe cómo cerró el modelo (la tool terminal que llamó pasa por él), y
con eso (`HostWorktrees`):

| Cerró con | El worktree |
| --- | --- |
| una salida (`submit_*`) | se borra. Si dejó algo sin commitear o sin pushear, queda en disco y se loguea como **error**: el agente no cumplió el contrato |
| `wait_for_event` | queda: la conversación sigue en ese mismo directorio |
| `fail_turn`, `yield_turn`, la corrida terminó sin cerrar el turno o el runner la cortó | se borra si está limpio; con trabajo sin pushear queda para la próxima corrida |

Nunca borra uno que otra corrida está usando, y `git worktree remove` va sin `--force`. La branch
local queda.

"Trabajo sin pushear" incluye un HEAD separado (un carril, o un rebase a medias) que ninguna
branch remota contiene. Y el host sólo borra worktrees que armó él (los anota en
`<WORKSPACE_DIR>/host-worktrees.json`), en una raíz propia: sin `WORKSPACE_DIR`, el host usa
`<IA_FLOW_HOME>/host-workspaces` y no la del runner. Si los dos corren en la misma máquina, la misma
task tendría el mismo path en las dos raíces compartidas, y el host podría borrarle al runner un
worktree en uso — no le des a los dos el mismo `WORKSPACE_DIR`.

**El respaldo:** al arrancar y cada 6 h el host barre lo que anotó. Borra todo lo que nadie usa y
está limpio y pusheado: una pausa que nunca se retomó (al retomarse se vuelve a armar en el mismo
path) o lo de un host que se cayó a mitad de una corrida. Lo que tiene trabajo sin pushear nunca se
borra solo: queda en el log para rescatarlo. Una corrida en un carril arma también el worktree de
la task del que cuelga: el host lo anota igual, y lo barre cuando nadie lo usa.

**Lo de un PR que ya se cerró (`ClosedPrWorktrees`).** El runner y cada host, al arrancar y cada
10 min, recorren los worktrees de sus clones y le preguntan a GitHub por los PRs de cada branch:

| Los PRs de la branch | El worktree, sus carriles y la branch local |
| --- | --- |
| alguno abierto, o ninguno | quedan |
| el último, mergeado hace más de 15 min | se borran con `--force`: lo que tenía ya está en la base (tras un squash, sus commits no están en ninguna branch remota y el chequeo de "sin pushear" nunca daría el visto bueno) |
| el último, cerrado sin merge hace más de 15 min | se borran si no tienen trabajo afuera del remoto: un PR cerrado se puede reabrir |
| el último, cerrado sin merge hace más de 7 días, con trabajo afuera del remoto | se guarda en `salvage/<owner>/<repo>/<worktree>-pr<n>.{bundle,patch}`, junto a `repos/` (los commits sin pushear y los cambios sin commitear, archivos nuevos incluidos), y se borran. Si no se puede guardar, quedan |

Un carril cuyo worktree de task no está (la task corrió en otro host, o se borró por otro camino)
no cuelga de ninguna branch: se decide por los PRs de su commit, y con el último cerrado hace más
de 15 min se borra, mergeado o no — es de lectura. Sin esto quedaban para siempre.

Los 15 min cubren lo que corre por el merge mismo; en el host, además, nunca toca un worktree (ni
uno de sus carriles) que una corrida está usando. Si GitHub no contesta, queda para el próximo
barrido. Lo que borra o deja, el runner y el host lo dicen en su log (`[workspace] …`).

**La telemetría del host es la del runner.** Sin `OTEL_EXPORTER_OTLP_ENDPOINT`, el host exporta
sus trazas y logs en OTLP/HTTP JSON estándar al runner (`/v1/hosts/telemetry/*`, con el token de
hosts); el runner los anota en su base (la bandeja los muestra con el nombre del host) y los
reexporta a su collector con sus `OTEL_EXPORTER_OTLP_HEADERS`. Cada tarea lleva el contexto de traza
del agente, así que el worktree, lo que hace el provider (las requests al modelo, las tools
nativas del CLI, los hooks) y los logs del host quedan en la misma traza y la misma ejecución
(`host.run <agente>`). Al host sólo le hace falta `logLevel`. Si no llega al runner,
queda su consola; con `OTEL_EXPORTER_OTLP_ENDPOINT` propio, exporta directo a ese collector.

Un `--event` (y `--replay-pr`, `--issue`) también monta la API de hosts (con `IA_FLOW_HOST_TOKEN`),
así un evento suelto puede correr un agente `remote:*` — para probar un host sin levantar `--serve`.

**Correr el flujo de un issue a mano (`--issue`).** Simula algo sobre un issue REAL y lo despacha
como el webhook que GitHub mandaría, por el intake: corre exactamente lo que correría en producción,
con la card, el PR y los labels reales.

- `--status <columna>`: su card llegó a esa columna (el mismo webhook que "re-ejecutar review" de la
  bandeja). La card tiene que estar en un board del runner.
- `--label <nombre>`: le pusieron ese label (`issues` `labeled`). **No** lo pone en GitHub.
- `--as <login>`: quién figura como autor (`sender`). Default `ia-flow-cli`.

Ojo: simular no toca GitHub, pero lo que hagan después los agentes sí es real (comentan, mueven la
card, piden review en Slack). No hay modo "en seco": los agentes escriben por su MCP de GitHub y sus
tools nativas, y un `--dry` que sólo frenara las acciones del engine mentiría.

Ejemplo, el e2e de un issue contra un host local (`IA_FLOW_HOST_TOKEN` igual en los dos):

```bash
bun run host:serve                      # o la imagen del e2e-host apuntando a este runner
bun run src/main.ts --config <runner.local.yaml> \
  --issue acme/subscriptions#1625 --label e2e-test   # card en Review: corre el e2e a pedido
```

**Reproducir lo guardado contra el engine (`--replay-events`).** La red de seguridad para cambiar
el engine o una config: toma una COPIA de la base del runner (`runner.sqlite`; nunca la viva, ni la
del pod en producción: `kubectl cp` a una carpeta aparte), monta el engine de esta config sin red
(`offline`: identidad de GitHub de prueba, sin MCP, ejecuciones en memoria) y, por cada evento
guardado con su payload (los derivados de una task; un webhook crudo no guarda el suyo), pide el
plan en seco (`Engine.explain`) y lo compara con lo que se decidió entonces (`event_log`): qué
pipeline corrió, cuál no y por qué. Por cada agente que eligió una salida en esa corrida compara,
con la traza (`execution_trace`), a dónde llevaría hoy esa salida (reporte y destinos). Lo que
corrió por la salida se lee de la ejecución (`ia.step.via: exit:<x>`) y, con el core v3, de su
flujo default cuando la pipeline no la reclamó (evento `agent.<id>.<x>` → `agent-default/<id>/<x>`
→ destinos con `default:<x>`). Cada evento compara sólo las salidas de su traza, en la pipeline
del span del agente: uno que retomó una ejecución pausada no repite las de antes de la pausa. No
corre nada ni escribe nada. Sale con 1 si hay diferencias; `--json <archivo>` deja el informe completo.
Un veredicto que cambia por un `whenText` cuenta como indeterminado (en seco no hay modelo), no
como diferencia. Con la misma config y el mismo engine el diff es cero: ése es el punto de partida
para enchufar otro engine.

```bash
kubectl cp -c runner <pod>:/state/runner.sqlite /tmp/replay/runner.sqlite
bun run src/main.ts --config <runner.yaml> --replay-events /tmp/replay/runner.sqlite \
  --since 2026-12-01T00:00:00Z --json /tmp/replay/informe.json
```

## MCP propios (`mcpHost:`)

A los MCP de `mcp:` los llama Anthropic (van en `mcp_servers` de la Messages API), así que tienen
que ser públicos. Los que no son de un tercero —Figma (`figma-developer-mcp`), la memoria de los
agentes (`server-memory`)— los levanta el runner con `--serve` y los publica en `/mcp/<id>` de su
mismo puerto, con un bearer propio por entrada (esos procesos no autentican nada):

```yaml
mcpHost:
  figma:
    command: [figma-developer-mcp, --port, '3333', --host, 127.0.0.1, --skip-image-downloads, --no-telemetry]
    upstream: http://127.0.0.1:3333/mcp
    token: ${FIGMA_MCP_TOKEN}          # sin resolver: no se levanta y /mcp/figma responde 503
  memory:
    command: [supergateway, --stdio, mcp-server-memory, --outputTransport, streamableHttp,
              --streamableHttpPath, /mcp, --port, '8931']
    upstream: http://127.0.0.1:8931/mcp
    token: ${MEMORY_MCP_TOKEN}
    env: { MEMORY_FILE_PATH: /state/memory.json }

mcp:
  - id: memory-mcp
    config:
      type: http
      url: https://<runner público>/mcp/memory
      authorizationToken: ${MEMORY_MCP_TOKEN}
      hosted: memory                   # se prueba contra su proceso, no contra la URL pública
```

Cada proceso se relanza si se cae; cinco caídas de menos de 10 s seguidas y queda caído (el
agente que lo nombra corre sin él, los webhooks siguen). `bun run memory-mcp` sigue sirviendo
para correrlo aparte, en local, detrás de un túnel.

## El bundle publicado (`ia-flow-runner.js`)

Cada release adjunta el runner como un solo archivo (`bun run release:package`,
`scripts/package-release.ts`), construido y probado con Bun **1.4.2**. La config no va adentro:
la trae cada deploy (`--config` o `RUNNER_CONFIG`), en cualquier carpeta. Sus actions
importan `@ia-flow/*` y `zod`, y el bundle se los sirve como módulos virtuales
(`src/bundle/modules.ts`) — con las mismas instancias que usa el runner. Un paquete que no esté en
esa lista rompe el arranque del deploy.

Las plantillas de proyecto (`templates/`, las que nombra `app: { templates }`) **sí** van adentro:
una macro de Bun (`src/config/templateSources.ts`, importada por `templateFiles.ts` con
`with { type: 'macro' }`) las inlinea al construir; desde el repo, la misma macro las lee al cargar.
`templatesDir()` elige la carpeta en este orden: `IA_FLOW_TEMPLATES_DIR` si está; corriendo desde el
fuente, `apps/runner-v2/templates/`; en el bundle, las embebidas materializadas en
`<IA_FLOW_HOME>/templates/<hash del contenido>/` (no se reescriben si ya están; se arman en un tmp
hermano y se renombran, y se borran las carpetas de otros hashes). Sus actions `.ts` cargan con los
mismos módulos virtuales que las de la config. `release:package` falla si el bundle no las trae, y
corre `scripts/smoke-release-bundle.ts`: arranca el `.js` construido, offline
(`--replay-events` sobre una base vacía), con `app: { templates: [desarrollo] }` y con la plantilla
materializada copiada como proyecto.

`GET /health` contesta 200 mientras el proceso vive: es la probe de k8s y del balanceador.

## Tareas bloqueadas por otras (`mark_blocked_by`)

Una card con prerrequisitos abiertos no corre sus agentes (las pipelines filtran
`item.blocked`, salvo las de agentes que admiten correr bloqueados, como los refiners técnicos).
Cuando se mergea el PR del último prerrequisito, el intake (`intake-unblock`) busca en
GitHub los issues que ése bloqueaba (`dependencies/blocking`) y emite `issue.unblocked` para cada
uno que quedó sin bloqueadores abiertos. Las pipelines de
reentrada de cada columna lo escuchan, así que la card vuelve al agente que le toca donde esté.
Vale para PRs de cualquier repo del catálogo.

### Avanzar sobre prerrequisitos construidos (`stacking:` de `project.yaml`)

Con `stacking`, una task que lleva su label no espera el merge de sus prerrequisitos: espera a
que estén **construidos** (con PR abierto). Lo usa una épica para construir todos sus hijos a la vez
y dejar a la persona sólo los merges.

```yaml
# project.yaml
stacking:
  label: epic-early
```

- **`item.blocked`** sólo cuenta los blockers sin PR abierto (`stackOf` en `@ia-flow/github-tools`).
  El board hace lo mismo con `blockedBy`, así revalidar una task, la bandeja y la vista de la épica
  coinciden con las pipelines.
- **Un prerrequisito de otro repo** no cambia nada más: la task se construye contra el contrato de
  su PRD.
- **Un prerrequisito del mismo repo** apila la rama: el evento trae `task.stack` (`branch`, `pr`,
  `issue`), `link_branch` crea la rama de la task desde la punta de la suya y `ensure_pull_request`
  abre el PR contra ella. Si hay varios del mismo repo, tienen que formar una cadena (cada PR
  apilado sobre el anterior); dos ramas independientes frenan hasta que se mergee alguna.
- **Al mergearse el prerrequisito**, `intake-unblock` emite `issue.base_merged` (con `from`, `to`
  y `mergedPr`) en vez de `issue.unblocked` para el dependiente cuyo PR estaba apilado sobre esa
  rama —tenga o no otros blockers—. La pipeline que lo escucha corre `retarget_pr` (el PR pasa a
  `to`, salvo que GitHub ya lo haya hecho) y después al implementer, que trae la base nueva. Ese
  hermano no recibe además `issue.pr_conflict`.
- **GitHub no vincula un PR que no apunta a la default branch** (ignora su `Closes #n`). El lector
  lo cubre sin ese vínculo: del PR al issue, por las palabras clave de su body; del issue al PR,
  por el PR abierto de su rama vinculada (`link_branch`). Al apuntarlo a la default, `retarget_pr`
  vuelve a guardar el body para que GitHub lo vincule y el merge cierre el issue. Esas lecturas
  (y el PR de la card desde la rama vinculada, en el board) son **sólo** de un proyecto con
  `stacking`: sin él, el intake y el board leen lo mismo que antes, sólo lo que GitHub vincula.

**Un PR que queda en conflicto con la base.** GitHub no manda ningún evento cuando un PR pasa a
`DIRTY`. `resolve_task` con `notifySiblingConflicts`, sobre el `pull_request` mergeado, mira el
`mergeable` de los PRs abiertos contra la misma base y publica `issue.pr_conflict` (con `mergedPr`)
sobre cada task que quedó en conflicto. Con `true`, sólo los hermanos de la épica del issue que cerró
el merge (con `mergedChild` y `epic`). Con `board`, además cada task abierta del board en ese repo
con PR, sea o no hermana (subscriptions#2261: un merge sin épica en común dejó un PR en Build en
conflicto, y nada lo relanzó). Un mismo merge no avisa dos veces a la misma task.

**Una épica que se entera de un hijo trabado.** `resolve_task` con `notifyParentOfLabels: [blocked]`
publica `issue.child_labeled` (`child`, `label`) sobre el padre cuando un sub-issue recibe uno de
esos labels, como `notifyParent` (`issue.child_closed`) y `notifyParentOfStatus`
(`issue.child_status_changed`).

## Lo que no se portó del ejemplo

- Las tools `memory_*` del implementer: la memoria es el MCP oficial (`memory-mcp` en
  `runner.yaml`: en un deploy, `mcpHost.memory`; en local, `bun run memory-mcp`), no tools
  nativas.
