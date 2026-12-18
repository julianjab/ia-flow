# @ia-flow/workspace

El checkout donde corre un agente: un clone persistente por repo y un `git worktree` por task,
con locks, reuso seguro y limpieza. Port de `@ia-flow/workspace` (ia-flow), más las piezas que lo
enchufan a [`@ia-flow/agent-engine`](../../agent-engine/core).

## Dos capas

- **`WorkspaceManager`** — el ciclo de vida, sin nada de engine: `ensureLocalClone`,
  `getOrCreateWorktree`, `cleanupTerminalWorktree`, locks por repo y por task. Corre git a través
  de un `ShellRunner` inyectado (`NodeShellRunner` en producción, un stub en los tests).
- **`actions/`** — lo que se agrega o se saca del engine, cada pieza por separado:
  - `WorkspaceSession` — el worktree de CADA corrida, a demanda.
  - `workspaceAction(name, session, policy?)` — `fs_read`/`fs_list`/`fs_grep`/`fs_write`/
    `fs_edit`/`bash_run` como `Action` sobre ese worktree. Se le dan a un agente como cualquier
    otra acción; sacarla del agente es sacarla de su lista.
  - Escrituras de un worktree: `claimWriter` (un solo subagente escritor por worktree, sin cola) y
    `withWriteLock` (mientras hay un escritor, las tools que escriben van de a una, también las que
    ya estaban corriendo; sin escritor, no esperan, como siempre). `claimWriter` no toma
    `withWriteLock`: no hay ciclo. `guard`/`verify`/`noteWrite`: lo que registra un subagente que
    escribió (para la corrida del padre): se verifica en cada `dirFor` de esa corrida y antes de
    `publish_branch`; cada escritura del agente por sus tools lo actualiza (`noteWrite`); la
    próxima corrida de la task lo verifica una vez antes de sincronizar y lo descarta. `withReapedBackground(ctx)`: la
    misma corrida, con sus `bash_run` matando lo que dejen de fondo (`reapOnExit`).
  - `GitReadAction` (`git_log`, `git_show`, `git_diff`, `git_blame`, `git_ls_files`) — git de
    solo lectura sobre el directorio de la corrida, para quien no tiene `bash_run` (un subagente).
    Ver «Las `git_*`» abajo.
  - `CleanupWorkspaceAction` — paso opcional de pipeline (`cleanup_workspace`) que suelta el
    worktree si no tiene trabajo en riesgo.
  - `RunAgentAction` (`run_agent`) — delega en un sub-agente de Claude Code del repo
    (`<worktree>/.claude/agents/*.md`), como la tool `Task`. La traducción vive acá, no en el
    engine: el cuerpo del `.md` es el system prompt, `model` (`sonnet`/`opus`/`haiku`) pasa a un
    id, y `tools` a las de disco sobre el mismo worktree (`Read`→`fs_read`, `Grep`→`fs_grep`,
    `Glob`/`LS`→`fs_list`, `Edit`/`MultiEdit`→`fs_edit`, `Write`→`fs_write`, `Bash`→`bash_run`; el
    resto se descarta). Sin `write` los sub-agentes sólo leen. El hijo corre fuera de la
    pipeline (`runForResult` del engine): no delega, no ocupa topes, entrega `summary`.

## Uso

```ts
import { Agent } from '@ia-flow/agent-engine';
import { NodeShellRunner, WorkspaceManager, WorkspaceSession, workspaceAction } from '@ia-flow/workspace';

const manager = new WorkspaceManager(new NodeShellRunner(), {
  reposBase: '/var/lib/agents/repos',     // clones, persistentes
  worktreeBase: '/var/lib/agents/wt',     // worktrees, uno por task
  githubToken: (repo) => tokenOf(repo),   // por comando de red, con su repo ({ owner, repo })
  syncBranchWithRemote: true,             // ver abajo
});

// Qué checkoutear para una corrida — lo decide la app, desde SU evento.
const session = new WorkspaceSession(manager, (ctx) => ({
  task: { id: ctx.event.payload.taskId, issueNumber: ctx.event.payload.number },
  repo: { name: 'subscriptions', githubOwner: 'acme', githubRepo: 'subscriptions' },
  branch: ctx.event.payload.branch,
}));

const reviewer = new Agent({
  id: 'reviewer',
  provider: 'anthropic-api',
  prompt: '...',
  actions: [
    workspaceAction('fs_read', session),
    workspaceAction('bash_run', session, { allow: ['git diff *', 'uv *'], deny: [] }).allowWrite(),
  ],
});
```

La primera tool de disco que el agente llama en una corrida prepara el worktree; las siguientes de
esa corrida lo reusan. Un agente sin tools de disco no clona nada.

## Qué cambia respecto de ia-flow

- **`NodeShellRunner`** en vez de `BunShellRunner`, sin la resolución de versión de Node con `fnm`
  para los hooks de `git commit`.
- **Logger por instancia** (`opts.log`) en vez del factory global `setLoggerFactory`.
- **`syncBranchWithRemote`** (default `false`, el comportamiento de ia-flow): al reusar un
  worktree, adelanta la branch a `origin/<branch>` si el remoto está por delante y es
  fast-forward. En ia-flow el único que escribe la branch es el engine; si la branch la pushea
  otro (un humano, otra máquina), sin esto un reviewer revisaría el commit viejo.
- **`cloneUrl`** — de dónde clonar (default GitHub).
- **`githubToken` por repo** (`repoCredentials.ts`): un string fijo, o un resolver que cada comando
  de red (clone, fetch, `ls-remote`, push, borrar la branch remota, publicar) llama con el repo de la
  operación — el del clone que hizo el manager, o el de `remote.origin.url` (la URL de `cloneUrl` o
  una de GitHub); sin repo reconocible, `undefined`. Uno sin argumentos sigue valiendo. Para un
  runner con una credencial por instalación de una GitHub App.
- **Worktree por carril** (`getOrCreateLaneWorktree`): los miembros de un grupo `parallel` del
  engine (ej. reviewer y e2e a la vez) comparten el evento, y `WorkspaceSession` los separa por
  `ctx.lane` en `<worktree de la task>--<carril>`, en `--detach` sobre la branch de la task (git no
  deja la misma branch en dos worktrees). Son de lectura: para verificar, no para pushear. Se
  refrescan con `checkout --force` (lo ignorado, como `node_modules`, sobrevive) y se borran con el
  worktree de la task.
- **Copias sin task** (`createSnapshot`/`releaseSnapshot`): un worktree en `--detach` de la rama
  por defecto (`origin/HEAD`, recién traída) en `<worktreeBase>/snapshots/<id>`, para leer un repo
  sin una task (el agente que delega `delegate_agent` del runner). Sin branch ni nada que publicar;
  quien la pide la suelta.
- No se portó `provisioners.ts`: depende de los tipos del engine de ia-flow (`WorkspacePlan`);
  su rol acá lo cumplen `WorkspaceSession` + `workspaceAction`.

## Límites

- La credencial viaja como `-c http.https://github.com/.extraHeader=…` en el argv de cada `git`
  de red (visible en `ps` mientras corre) — nunca en `.git/config`, así que un agente con
  `fs_read` o `git config` no la ve. Mismo trade-off que ia-flow. Va scopeada a GitHub y con
  `core.hooksPath=/dev/null`: git pasa los `-c` a sus hooks por `GIT_CONFIG_PARAMETERS`, y un hook
  que un agente dejó en el clone compartido leería el token.
- `WorkspaceSession` no toma el lock por task del manager (el engine no tiene un "fin de corrida"
  donde soltarlo): que dos corridas de la MISMA task no se pisen es trabajo del que despacha.

## Las `git_*` (`gitRead.ts`, `gitProcess.ts`, `actions/GitReadAction.ts`)

El modelo nunca le pasa a git un string que git interprete a su manera:

- **Revs:** `HEAD`, `origin/<rama>` o un hash (7–64 hex), con `~N` (N ≤ 999) o `^`. Sin `-`
  adelante, sin `..` (un rango se pide con `from`/`to` y lo arma el código), sin `@{…}`, `:` ni
  componentes que empiecen o terminen en `.` o terminen en `.lock`. Cada uno se resuelve ANTES a
  un SHA completo: `HEAD^{commit}`, `refs/remotes/origin/<rama>^{commit}` explícito, o
  `--disambiguate=<hash>` (que mira objetos, no nombres de ref). Ningún tag, otro remoto,
  `refs/pull/*` ni rama local llega a resolverse; un tag con el nombre de un hash corto no gana.
  Un hash, además, tiene que ser un commit que alcance HEAD o alguna rama de `origin`: el clone es
  compartido, y `--disambiguate` encontraría también el commit sin pushear de la rama local de
  otra task.
- **Rutas:** relativas, sin `..`/`.`, sin `-`, `/` ni `:` adelante, siempre después de `--` (o de
  `--end-of-options` y el SHA, en `ls-tree`) y con `GIT_LITERAL_PATHSPECS=1`.
- **Sólo objetos:** `git_diff` compara dos commits, `git_blame` lee el blob de un rev (nunca
  `--contents`), `git_ls_files` es `ls-tree` del commit. Ninguna toca el worktree ni el índice: no
  corre un filtro `clean`, no se refresca el índice, no se toma un lock.
- **Neutralizado:** el git del sistema por ruta absoluta (`systemGit`: `/usr/bin/git` o `/bin/git`,
  de root y no escribible por grupo u otros; si no, falla cerrado), sin shell, `PATH=/usr/bin:/bin`,
  el stderr que vuelve al modelo sin rutas del runner (`<copia>`, `<ruta>`), env vacío (`gitEnv`: nada del runner, ni `GIT_DIR` ni
  `GIT_CONFIG_PARAMETERS`; `GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_GLOBAL=/dev/null`,
  `GIT_OPTIONAL_LOCKS=0`, `GIT_NO_LAZY_FETCH`, `GIT_CEILING_DIRECTORIES` = el padre del
  directorio), y `-c` que pisan lo del `.git/config` del clone que podría ejecutar algo
  (`core.pager`, `core.fsmonitor`, `core.hooksPath`, `diff.external`, `gpg.*`,
  `log.showSignature`, `protocol.allow=never`…), más `--no-ext-diff --no-textconv
  --no-show-signature --ignore-submodules=all` donde aplica.
- **Topes:** 64 KB de salida, 20 s, `max_count` ≤ 200, patrones ≤ 200 caracteres, `blame` ≤ 2000
  líneas. El proceso nace en su propio grupo: el plazo o el tope matan el grupo entero.
- **Versión:** git ≥ 2.24 (`--end-of-options`); se mira una vez y falla cerrado.
- **Dónde está git:** sólo `/usr/bin/git` o `/bin/git`. Una imagen con git sólo en
  `/usr/local/bin` hace fallar cerrado las `git_*` (no el runner): instalalo en `/usr/bin`. En
  macOS, `/usr/bin/git` es el shim de `xcrun`: sin las Command Line Tools, la primera `git_*` abre
  el diálogo de instalación en esa Mac.

**Copias huérfanas:** `createSnapshot` anota su dueño (`snapshots/.owners/<id>.json`: PID, host,
hora) y `sweepSnapshots` sólo suelta una cuyo dueño es de esta máquina y ya no vive, o que tiene
más de 24 h: otro proceso sobre el mismo `snapshots/` (otra réplica, un `--event` a mano) no pierde
las suyas. El dueño anota también el espacio de PIDs (`/proc/self/ns/pid`): dos contenedores con el
mismo hostname y el volumen compartido no se miran los PIDs entre sí (sólo cuenta la edad).

**Qué ve:** la copia de `createSnapshot` es un worktree cuyo `.git` apunta al gitdir del clone
compartido: lee su `config` (lo escribe el runner) y los objetos de TODAS sus ramas. Es lo que la
persona ya puede leer del repo (`assertCanRead`), pero sólo se llega por los revs de arriba.

`tests/gitRead.test.ts` corre cada defensa con git real contra un clone cuyo `.git/config` y
`.gitattributes` intentan ejecutar algo (pager, alias, diff externo, textconv, filtro, fsmonitor,
gpg) y con variables del runner que no tienen que llegar; cada una tiene un test que se rompe si
se la saca.
