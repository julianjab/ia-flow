# @ia-flow/provider-anthropic-cli

`Provider` de `@ia-flow/agent-engine` sobre el CLI `claude` (Claude Code). El agente corre como
una sesión del CLI en el worktree de la task, con **todo el CLI habilitado** (sus tools nativas,
`Task`, los `.claude/agents` del repo; `--dangerously-skip-permissions`) y, por MCP, las tools
que el agente tiene configuradas.

```ts
providerRegistry.register(
  new ClaudeCliProvider({ id: 'claude-tmux', mode: 'tmux', cwd: (ctx) => session.dirFor(ctx) }),
)
```

## Cómo corre una corrida

- **Modos:** `print` (`claude -p`, headless) o `tmux` (sesión interactiva
  `iaflow-<agente>-task-<n>`, se mira con `tmux attach`; `surface: true` la abre en iTerm). En
  `tmux`, si el CLI abre con el diálogo de confianza del worktree ("Yes, I trust this folder"),
  el launcher lo acepta solo (`sessions/trustDialog.ts`): `--dangerously-skip-permissions` no lo
  saltea y cada task trae un worktree nuevo.
  - Sólo si el diálogo pregunta por **el worktree de esa corrida** (la ruta, o su `realpath`). Si
    pregunta por otra carpeta, no presiona nada: cierra la sesión y la corrida falla con el motivo.
  - Si abre con "No, exit" marcado (Claude Code 2.1.3xx), baja con ↓ y da Enter recién cuando la
    pantalla muestra "Yes" marcado. Nunca da Enter con "No" marcado. Una ↓ que llega antes de que
    el CLI lea el teclado se pierde sin redibujar nada: si en 1 s la pantalla no cambió, la repite
    (hasta 4 en toda la mirada). Después de una ↓, el Enter espera 1 s desde la última y "Yes"
    en dos capturas seguidas: una ↓ que llegó tarde no vuelve a "No" detrás del Enter.
  - Deja de mirar en cuanto el CLI muestra su prompt listo: lo que imprima el agente después
    (aunque imite el diálogo) no recibe teclas.
  - Mira el panel 90 s desde que arranca la sesión (`trustWatchMs`): el shell de login y el CLI
    pueden tardar en una máquina cargada. Si al final el diálogo sigue abierto, cierra la sesión y
    la corrida falla con el motivo, en vez de quedar colgada hasta el timeout de la corrida.
  - Cada paso queda en el log (`provider-anthropic-cli`): qué marca vio, cada tecla y por qué se
    negó. Nunca el contenido del panel.
  - Un diálogo con otro texto no se reconoce y no se toca: la corrida espera hasta su timeout.
  - **Los MCP del repo (`rejectProjectMcp: true`, para un host en la máquina de una persona).**
    Al lanzar, el provider lee el `.mcp.json` del worktree y los de las carpetas de arriba (el CLI
    también los lee), hasta el home, partiendo del `realpath`. Pone todos sus servidores en
    `disabledMcpjsonServers` del `--settings`, en JSON y nunca por la línea de comandos: el CLI no
    los lanza ni pregunta por ellos. Siguen los MCP de la corrida (`--mcp-config`) y los del propio
    host (su config de usuario y sus plugins: el Playwright de un e2e, por ejemplo). Para acotar
    también ésos, `hostMcp` (abajo).
    - Falla cerrado: un `.mcp.json` que es un symlink, que no se puede leer o que no es JSON válido
      hace fallar el lanzamiento con el motivo.
    - Si el CLI igual pide aprobar un MCP del repo, el launcher no lo acepta: cierra la sesión y
      la corrida falla con el motivo. Un `.mcp.json` que aparece a mitad de corrida no abre el
      diálogo: el CLI los lee al arrancar.
    - Sin la clave (el runner, los pods) nada cambia.
    - Sólo sale de la config del provider (la del host): el `providerConfig` de un agente no la
      puede apagar (`mergeClaudeCliConfig` la ignora). Y con ella activa, la corrida no arranca si
      `args` trae `--settings`, `--setting-sources`, `--mcp-config` o `--strict-mcp-config`
      (también `--flag=valor`): un segundo `--settings` podría pisar el que la aplica.
    - Un `.mcp.json` que es un symlink y no es del usuario del host (sólo puede pasar arriba del
      home) se ignora, pero el CLI lo sigue y lee. No se ejecuta nada: el `--settings` deja
      `enableAllProjectMcpServers: false` y, si el CLI pregunta por uno de sus servidores, el
      launcher lo rechaza.
    - Le gana a un `.claude/settings.json` del repo que habilite el servidor
      (`enableAllProjectMcpServers`, `enabledMcpjsonServers`): probado con Claude Code 2.1.311.
  - **Los MCP del host (`hostMcp: [...]`, para un host en la máquina de una persona).** Sin esto,
    la sesión carga, además de los de la corrida, todos los MCP de la máquina: los de la config de
    usuario (su Slack, sus bases), los de sus plugins y los del repo. Con `hostMcp`, corre con
    `--strict-mcp-config`: sólo el `--mcp-config`, que lleva el MCP de la corrida, los externos
    del agente y los de esta lista, copiados por nombre del `mcpServers` de usuario del host
    (`$CLAUDE_CONFIG_DIR/.claude.json` o `~/.claude.json`; no los de un proyecto). `[]` es sólo la
    corrida. El Playwright de un e2e se presta nombrándolo: `hostMcp: [playwright]`.
    - Falla cerrado: una config de usuario que no se lee o no es JSON, un nombre que no está o uno
      que choca con un MCP de la corrida hacen fallar el lanzamiento con el motivo.
    - Como `rejectProjectMcp`: sólo sale de la config del provider (un agente no la apaga ni la
      amplía) y, con ella, `args` no puede traer `--settings`, `--setting-sources`, `--mcp-config`
      ni `--strict-mcp-config`.
    - Sin la clave (el runner, los pods) nada cambia. Un host con identidad (`host.auth: github`)
      con `claude-cli` y sin `hostMcp` lo avisa al montar.
    - **Lista de permitidos que falla cerrado.** El `--settings` lleva un `PreToolUse` local (un
      `printf`, sin red) que niega cualquier tool `mcp__<servidor>__*` de un servidor que no está
      en el `--mcp-config`. Lo que el CLI cargue de más no se puede llamar: uno propio de una
      versión nueva, Chrome, `computer-use`, el IDE o un conector de claude.ai. Un nombre que el
      CLI normalice distinto también queda negado. También niega siempre `ListMcpResourcesTool` y
      `ReadMcpResourceTool`, que leen recursos de cualquier servidor cargado y no empiezan por
      `mcp__`. El hook contesta el JSON de deny y además sale con `exit 2` (motivo en stderr): el
      CLI lo toma como bloqueo aunque deje de leer `permissionDecision`. Probado con el CLI real
      (2.1.352, `-p` con haiku): con dos MCP locales, la tool del que no está en la lista vuelve
      como `PreToolUse:… hook error` y aparece en `permission_denials`; la del permitido contesta.
      Con el mismo `--settings` que genera el código, también quedan negadas
      `ReadMcpResourceTool` sobre el servidor de más y la tool del servidor de más llamada desde un
      subagente (Task): el transcript del subagente sólo tiene el error del hook.
    - Los prompts de un MCP se exponen como `/mcp__<servidor>__<prompt>`. El hook niega
      `SlashCommand`, la tool que los invocaría. Con 2.1.352 en `-p` el modelo no tiene ninguna
      tool para invocarlos: lo intentó, no encontró ninguna y el servidor no recibió ningún
      `prompts/get`.
    - La lista niega **por nombre de tool**. Si una versión del CLI mueve los comandos o los
      prompts de MCP a otra tool (por ejemplo `Skill`), volverían a estar al alcance: al cambiar
      de versión, revisar la lista (`MCP_ANY_SERVER_TOOLS`) junto con la prueba de `/mcp`.
    - El prompt de la corrida nunca tiene que empezar con `/`: un `/mcp__<servidor>__<prompt>` al
      principio podría tomarse como slash command, sin pasar por el hook.
    - Supuesto: un servidor cuyo nombre empiece con `<permitido>__` pasaría la negación. Con
      `--strict-mcp-config` sólo se cargan los del `--mcp-config`, que arma el runner.
    - Además, para que no se carguen, la sesión va con `--no-chrome` y el `--settings` apaga
      `BUILTIN_PLUGIN_MCPS`. `computer-use` arranca apagado; ia-flow no lo apaga (no hay clave
      conocida para eso), pero sus tools quedan negadas por la lista.
    - Probado con Claude Code 2.1.352, mirando `/mcp` en una sesión real, sin prompts. La sesión
      tenía config de usuario, plugins instalados, un `--plugin-dir` de prueba y un `.mcp.json`
      de proyecto:
      - `--strict-mcp-config` deja afuera los de usuario, los conectores de claude.ai, los de
        plugins (instalados y `--plugin-dir`) y los del proyecto.
      - NO deja afuera los que trae el propio CLI: `claude-in-chrome` (20 tools) y el plugin
        `cc-plugin-easel@builtin` (1 tool).
      - Con `--no-chrome` y ese plugin apagado, queda sólo el `--mcp-config` más `computer-use`
        (apagado).
      - El `--settings` le gana a un `.claude/settings.json` del repo que vuelve a prender el
        plugin.
    - Con otra versión del CLI, el host lo avisa al montar (`HOST_MCP_TESTED_CLI`): la lista
      sigue negando lo que sobre, pero hay que repetir la prueba de `/mcp`.
      La versión se lee del `claude` que resuelve el `PATH` del host (`resolveBin`). Con el
      mismo usuario, ese chequeo no agrega ni quita seguridad: es el mismo binario que lanza
      cada corrida. Sólo avisa si cambió la versión.
    - Con `hostMcp`, `args` tampoco puede traer `--chrome`, `--ide` ni `--plugin-dir`, y `env`
      no puede traer `ENABLE_CLAUDEAI_MCP_SERVERS`.
    - **No cubre** lo demás que el repo define en `.claude/settings.json`: `hooks` (como
      `SessionStart`), `statusLine`, `apiKeyHelper` y plugins. Eso corre al aceptar la confianza.
      En la máquina de una persona, un host sólo debería tomar repos de confianza.
      Tampoco `hostMcp`: «sin MCP de más» no cubre los `hooks` del `.claude/settings.json` del
      repo, que se SUMAN a los de la sesión y ejecutan comandos.
  - **Riesgo conocido:** aceptar la confianza habilita lo que el repo clonado define para el CLI:
    los hooks de su `.claude/settings.json` (y su `.mcp.json`, si se aprueba), o sea, código del
    repo que corre al arrancar con el usuario del host. En la máquina de una persona, un host
    sólo debería tomar repos de confianza.
- **Servidor local** (`RunServer`, `127.0.0.1`, puerto efímero, un token por corrida):
  - `POST /mcp/<token>` — el MCP `ia-flow`: `tools/list` y `tools/call` sobre el `Tool[]` de la
    corrida (sus actions + `submit_*`/`fail_turn`/`yield_turn`/`wait_for_event`). Se ejecutan en
    el runner, con el `ctx` de la corrida.
  - `POST /hooks/<token>/<Evento>` — los hooks de Claude Code (`curl` desde el `--settings`):
    `Pre`/`PostToolUse` abren y cierran un span `execute_tool` por tool nativa (colgado del span
    del agente, sale por OTLP); `PostToolUse` entrega el inbox como `additionalContext`, junto
    con el aviso de vencimiento cuando toca (ver «Límite de tiempo»); `Stop`
    no deja terminar sin cerrar el turno (insiste `maxStopNudges` veces) y entrega lo que llegó.
    Se reenvían también `SubagentStop`, `SessionStart` y `UserPromptSubmit`.
- **La traza, a medida que pasa** (nada acumulado al final):
  - **Un log por hook** (`hookTaxonomy.ts`, la taxonomía de v1) dentro de la traza del agente y
    con `ia.execution.id`: `tool.pre` (debug), `tool.call` + `tool.result` (apareados por
    `ia.tool.use_id`), `subagent.start` (un `Task`), `subagent.stop`, `agent.prompt`, `agent.stop`,
    `agent.session_start` — el nombre va también en `ia.hook.event`. Inputs, respuestas y prompts
    recortados a 10 KB; `ia.tool.is_error` sólo con un flag explícito (`is_error`/`isError`/
    `success`), nunca adivinado por `stderr`.
  - **Un span `chat <model>` por request al modelo**, leído de la transcripción que el CLI escribe
    (`transcript_path` de cada hook): `TranscriptTail` lee sólo los bytes nuevos (guarda el offset
    y una última línea a medio escribir), junta las líneas de un mismo `message.id` quedándose
    con el último `usage`, y emite cada mensaje apenas se completa — el último, en el `Stop` o al
    cerrar la corrida. Atributos GenAI (`gen_ai.usage.*_tokens`, incluidos los de cache) colgados
    del agente, y el texto a `ctx.onText`. Una sesión retomada no re-emite su historia. Si la
    transcripción falta o no se lee, la corrida sigue igual.
- **Archivos de la sesión** (carpeta 0700, archivos 0600, se borran al terminar):
  `--append-system-prompt-file` (los `systemPrompts` del agente + la nota de sesión
  desatendida, que termina con el límite de tiempo), `--settings` (`env` con `CLAUDE_CODE_OAUTH_TOKEN` + hooks), `--mcp-config`
  (`ia-flow` + los MCP externos del agente). Uno con token fijo va con su header; uno con token
  renovable (una función, como el installation token de GitHub, que vence a la hora) va por el
  servidor local (`/upstream/<corrida>/<id>`, `McpUpstream.ts`): cada request sale con el token del
  momento y un 401 fuerza uno nuevo y se reintenta una vez. El CLI lee el `--mcp-config` al
  arrancar y no lo relee: con el header fijo, una corrida de más de una hora perdía el MCP.
- **Fin del turno:** cuando el modelo llama una tool terminal por MCP, el provider corta la
  sesión y el engine lee la salida elegida. Si la sesión termina sin cerrar el turno, o supera
  `timeoutMinutes`, el resultado es `error`.
- **Límite de tiempo, visible para el agente** (`RunDeadline` de `@ia-flow/provider-shared`): al
  arrancar la corrida se fija la hora de corte (`timeoutMinutes` efectivo, default 120). La nota
  de sesión desatendida termina con el brief —el límite en minutos y la hora de corte en UTC— y
  `PostToolUse` agrega un aviso a ≤15 min y otro a ≤5 min del corte (25 % y 10 % del total en
  timeouts cortos), una vez cada uno. El timer que corta la sesión usa esa misma hora. Una
  corrida retomada (tras `wait_for_event`) arranca su propio plazo.
- **Conversación:** la sesión del CLI. Arranca con `--session-id <uuid>` (guardado apenas
  empieza: sobrevive a un reinicio del runner) y se retoma con `--resume <id>` — tras
  `wait_for_event` o un reinicio —, con lo que pasó como prompt.
- **Credencial:** `ANTHROPIC_API_KEY` se borra del ambiente; gana `CLAUDE_CODE_OAUTH_TOKEN`.

## Config

Por provider (`runner.yaml`, `providers.<id>` con `type: claude-cli`) y por agente
(`providerConfig`, gana clave por clave): `mode`, `model`, `args`, `env`, `surface`,
`timeoutMinutes`, `maxStopNudges`, `disallowedTools`. Estricta: una clave de otro provider es un
error al montar.

`timeoutMinutes` (default 120) es cuánto dura una corrida antes de cortar la sesión: el agente lo
ve en su system prompt, con la hora de corte en UTC, y recibe los avisos de vencimiento (ver «Cómo
corre una corrida»).

`disallowedTools` va a `--disallowedTools`. Sin fijarlo, depende del modo: `print` esconde las
tools de background (`Monitor`, `ScheduleWakeup`, `Cron*`) —devuelven al instante, nadie despierta
al modelo y las vuelve a armar en loop—; `tmux` no esconde ninguna. Fijarlo reemplaza ese default
(`[]` las habilita todas).
