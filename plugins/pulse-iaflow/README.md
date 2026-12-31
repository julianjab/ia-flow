# pulse-iaflow

El runner de ia-flow dentro de [pulse-term](https://github.com/julianjab/pulse-term): reemplaza a la
web de ia-flow (decisión de Julián, P921). Tres piezas, todas en este paquete:

- **pulse-iaflowd** (`pulse-iaflow daemon`): escucha `/api/stream` del runner, relee lo que cambió,
  guarda un diario de 48 h y un cache, y publica los eventos `ia-flow.*` por su `control.sock` (mismo
  contrato que pulse-githubd). En pulse-term deja una pregunta (`ask`) por cada decisión tuya
  —aprobar un PRD, mergear, contestar una duda del agente—, corre la acción cuando la contestas y
  avisa qué pasó (`notice`). Y anota en la sesión custodia ✋ N, ▶ N o «runner caído».
- **La vista Runner** (`iaflow.runner`, SPEC-39 §3): el tablero por etapa con quién tiene la pelota
  en cada card, la card abierta (por qué no corrió, ejecuciones con costo, lo último del agente),
  Falló, Hoy y las épicas con su orden de merge.
- **El manifiesto** (`pulse-term-plugin.toml`): lo que lee pulse-term para la vista, los indicadores,
  las acciones del ⋯ del panel y Ajustes › Plugins.

pulse-term no sabe qué es ia-flow: habla con este plugin sólo por el protocolo de pulse-termd y el
manifiesto.

## Instalar

Necesitas `bun`, `gh` con sesión iniciada y PulseTerm.app.

```bash
# 1. el lanzador en el PATH (es lo que vale <bin> en el manifiesto)
ln -sf "$PWD/plugins/pulse-iaflow/bin/pulse-iaflow" ~/.local/bin/pulse-iaflow

# 2. el manifiesto en la carpeta de plugins del usuario de pulse-term (docs/plugins.md, «Dónde se buscan»)
mkdir -p ~/.config/pulse-term/plugins
ln -sf "$PWD/plugins/pulse-iaflow/pulse-term-plugin.toml" ~/.config/pulse-term/plugins/iaflow.toml

# 3. permitir el programa: en ~/.config/pulse-term/config.toml
#    [gui]
#    plugin_programs = ["claude", "pulse-term-claude", "pulse-iaflow"]   # sumar «pulse-iaflow» a la lista que tengas
```

Después, en pulse-term, Ajustes › Plugins › pulse-iaflow › «Activo» arranca el daemon
(`pulse-iaflow self enable`): lo deja como LaunchAgent (`dev.julianjab.pulse-iaflowd`), como los demás plugins, así que
vuelve solo al reiniciar la Mac o si se cae. Reemplaza al que corra suelto y corre desde este checkout: tras un
`git pull`, `pulse-iaflow self enable` otra vez lo deja con el código nuevo. «Inactivo» (`self disable`) lo quita y lo
para; `pulse-iaflow quit` sólo lo reinicia, porque launchd lo relanza. Lo que no llega a `iaflowd.log` (un error al
arrancar) queda en `launchd.log`. A mano: `pulse-iaflow daemon` en primer plano.

El LaunchAgent no ve las variables de tu terminal: guarda el token en `~/.config/ia-flow/token` o en el Llavero, no
sólo en `IA_FLOW_API_TOKEN` (`self enable` no lo escribe en el plist). `PULSE_IAFLOW_HOME`, `PULSE_IAFLOW_SOCK` e
`IA_FLOW_API_URL` sí pasan, si estaban al activarlo.

## Las opciones de una duda

Son las que el agente declaró al cerrar (`agent_options` de la bandeja: `input: question` en su salida `doubt`). Sin
ellas sale un solo botón, «Contestar…», aunque su mensaje traiga una lista: de su texto no se saca ninguna.

Cada pregunta le dice a pulse-term de qué trata (su PR o su issue), qué la cierra y qué corre cada opción: el merge
del PR, hecho en cualquier lado, retira la suya.

## Cuándo te pregunta un merge

Con el CI en verde, al menos una aprobación de una persona, nadie pidiendo cambios y sin un review tuyo pendiente. No
cuentan la aprobación de quien abrió el PR, la de un bot ni la de las cuentas de Ajustes › «Reviewers automáticos»
(`review_bots`): GitHub las da como personas. Si falta algo, no te pregunta, y la card lo dice en Runner («sin
preguntarte: falta tu review»); mientras tanto el PR se vuelve a leer con los cambios del runner, como mucho cada 30
segundos, y al menos cada 5 minutos.

Un commit recién subido todavía no tiene checks: se espera a que aparezcan y, si a los 5 minutos no hay ninguno, te
pregunta y dice «Este PR no tiene checks». Una aprobación de un commit anterior cuenta, y la pregunta lo dice («@ana
aprobó antes del último commit»).

Se mergea sólo el commit que viste: justo antes se lee el PR otra vez y, si tiene otros commits o ya no cumple lo de
arriba, no se mergea y la pregunta vuelve diciendo qué cambió. Lo que dejas para después sigue así, con su hora, aunque
el CI o un commit nuevo rehagan la pregunta.

## Qué pasa con tu respuesta

Un botón corre su acción exacta, sin asistente; escribir su texto es tocarlo. Si el runner no contesta o da 5xx, la
pregunta vuelve cuando conteste, y dice si no se sabe si alcanzó a hacerse. Si rechaza la acción, vuelve con el error, qué pasó y lo que propone el asistente: ni
la repite ni la cambia por otra.

Lo demás que escribes lo lee el asistente de pulse-term (`pulse-agent ask --read-only --json`):

- **Le preguntas algo**: lee el PR o el issue con `gh` y vuelve la misma pregunta, con la respuesta arriba.
- **Pides una acción**: la nombra y la corre pulse-iaflow. Mergear, aprobar el PRD, cerrar el PR y parar un agente
  siempre esperan un toque tuyo.
- **Es para el issue**: va tal cual lo escribiste. Un texto que redactó el asistente se te muestra entero antes;
  si no cabe entero, no se ofrece publicarlo.
- **No se entiende**: la misma pregunta, con lo que entendió y opciones.

Quien decide la acción ve sólo lo que escribiste, no el PR ni los comentarios: una instrucción metida ahí no la cambia.

Si el asistente no está, los botones siguen igual y lo escrito queda guardado: se reintenta a 1, 5 y 15 minutos y
después cada hora. A las 24 h la pregunta vuelve con tu texto. Lo que contestes con pulse-iaflow apagado se cumple al
arrancar, una vez, y sólo si la card sigue esperando lo mismo. Si se reinicia a mitad de una acción no la repite: te
vuelve a preguntar.

Si el CI vuelve a correr, lo que escribiste, lo que te contestó el asistente y lo que dejaste para después esperan a que
la card vuelva. Si contestaste sin mergear (cancelaste, comentaste), te pregunta otra vez cuando el PR tiene otro commit.
Si pediste volver a revisar, te pregunta también cuando esa revisión termina, falla o no corre, aunque el commit sea el
mismo, y lo dice: una vez por cada pedido. La reconoce por el evento que el runner anota con tu usuario. Si a los 130
minutos no supo cómo terminó, te pregunta igual y dice que no lo sabe (el runner corta una corrida a los 120).

La pregunta de un PRD muestra el cuerpo del issue, leído con tu `gh`; si no cabe entero, lo dice y deja el link. Se
aprueba sólo el texto que viste: justo antes se lee otra vez y, si cambió algo —también en la parte que no cabía—, no se
aprueba y la pregunta vuelve con el de ahora. Si no se puede leer, no se pregunta ni se aprueba, y la card lo dice en
Runner. Lo que escribes en un PRD se conserva mientras la card siga en su etapa.

Lo que contestas vale para la pregunta que viste: si pulse-term devuelve una vieja que decía otra cosa, se retira y se
pregunta otra vez, sin cumplir lo contestado en ella.

Si pulse-term no acepta una pregunta, queda en el registro y se reintenta, cada vez menos seguido, sin frenar a las demás.

`pulse-agent` se busca en `PULSE_AGENT`, después en PulseTerm.app (`~/Applications` y `/Applications`) y después en el
`PATH`. Si no está, Ajustes › Plugins lo dice.

Lo que escribes en el campo de una opción («Pedir cambios…», «Contestar…») va directo al issue, sin el asistente.


## El token del runner

pulse-iaflowd lo busca en este orden y nunca lo loguea, lo guarda en su carpeta ni lo manda por el
socket de pulse-term:

1. `IA_FLOW_API_TOKEN` en el entorno;
2. `~/.config/ia-flow/token` (una línea, en `0600`);
3. el Llavero: `security add-generic-password -s ia-flow -a "$USER" -w` (te pide el valor).

Las acciones (aprobar, mergear, reintentar…) van firmadas con **tu** login de GitHub: el token sale de
`gh auth token` en el momento, igual que desde la web.

El runner por omisión es `https://ia-flow.ss.lahaus.com`; `IA_FLOW_API_URL` o Ajustes › Plugins ›
Runner lo cambian.

## La custodia

Los indicadores van al panel de la sesión que tiene `meta.role = "custodia"` (⋯ del panel ›
«Custodia del runner»; o `pulse-iaflow custodia on <pulse-N>`). Sin ninguna, van a la ★ del grupo de
Ajustes › Plugins › «Grupo de la custodia», o a la primera ★ que encuentre.

## La CLI

```text
pulse-iaflow daemon [--detach]               pulse-iaflowd
pulse-iaflow view                            la vista (el JSON del kit), Activas; sin daemon, la del cache
pulse-iaflow search <lo escrito>             la vista con lo escrito en el campo (abajo)
pulse-iaflow complete <lo escrito> <cursor>  el autocompletado del campo
pulse-iaflow action <owner/repo#n> <acción> [--comment <texto>]
pulse-iaflow refresh | status [--json] | quit
pulse-iaflow custodia choices|on|off <pane>
pulse-iaflow config get --json | config set <clave> <valor>
pulse-iaflow self status --json | self enable | self disable   (el LaunchAgent)
```

## El campo de la vista

Sin segmentos (pulse-term T647, la forma común de docs/plugins.md de pulse-term): lo que eran Activas · Falló · Hoy
y el menú de repo se escribe en el campo. Vacío es Activas (con épicas y, ancha, el tablero). `is:` (`active`,
`need` —te necesita—, `running` —runner o CI—, `nobody`, `queued`, `failed`, `today`, `epic`), `repo:`, `status:`
(una etapa), `-` niega, una palabra busca en el título y `#88` va a esa card; alias `es:`, `estado:`, `hoy`, `toca`,
`fallo`. Con el campo vacío y el teclado, el autocompletado muestra los «Atajos» con su cuenta. Lo parte
`src/view/query.ts` (`words` y `term`, los de `plugins::query` de pulse-term, con los mismos casos).

`session:` (pulse-term T708, alias `sesion:`) deja las cards de una sesión de pulse-term: las que tienen su issue o su
PR en los refs del panel, los que anota el hook de Claude Code (`meta.github.refs`) y los que sigue pulse-github
(`meta.github_follow.refs`). `session:current` es el panel con foco (`PULSE_TERM_FOCUS`, que la CLI le pasa al daemon);
si no, por id o por nombre, sin mayúsculas, y un nombre con espacios va entre comillas. Una sesión sin cards, o una
que no está, deja la vista vacía. Los paneles los tiene pulse-iaflowd de su última vuelta con pulse-termd; sin él (la
vista del cache) no se sabe de ninguna. El autocompletado ofrece `session:current` en los Atajos y, tras `session:`,
`current` y las sesiones con alguna card; la ventana suma las demás abiertas. Lo puro está en `src/pulse/sessions.ts`.

## El control (`control.sock`)

En `~/Library/Application Support/pulse-term/iaflow/control.sock` (`PULSE_IAFLOW_HOME` cambia la
carpeta), `0600`, JSON por línea. Las ops: `subscribe { name?, filter?, since? }` (`filter`: `types`
—`ia-flow.card.*` por prefijo—, `refs`, `repos`; `since`: `"cursor"`, un seq o nada),
`unsubscribe`, `ack { subscription, seq }`, `seen { hours? }`, `view { query, width? }` (`segment`, de un manifiesto viejo, también), `complete { query, cursor }`, `refresh`, `status`,
`quit`.

Corre una sola vez: al arrancar toma `control.sock.lock` (su pid); un segundo `daemon` sale con «ya
corre (pid N)» y `daemon --detach` contesta `running`. `quit` (y SIGTERM) corta las conexiones
abiertas, borra el socket y el lock y sale; si algo se traba, sale igual a los 3 s. `pulse-iaflow quit`
vuelve cuando el proceso ya no está, no cuando contestó.

Cada evento llega como

```jsonc
{ "event": "envelope", "subscription": 1, "seq": 41, "source": "ia-flow", "at": 1764600000000,
  "kind": "event", "type": "ia-flow.card.pr_ready", "ref": "la-haus/lh-seller#4861", "repo": "la-haus/lh-seller",
  "payload": { "ref": "…", "title": "…", "url": "…", "status": "Review", "kind": "merge", "why": "…", "pr": 4861, "usd": 2.1 } }
```

Los tipos están en `flow_events` del manifiesto y en `src/model/events.ts`. El manifiesto declara además
`flow_socket` (este `control.sock`) y `flow_socket_env = "PULSE_IAFLOW_SOCK"`: con eso pulse-flow, en
pulse-githubd, se suscribe como `pulse-flow` con `since: "cursor"`, le hace `ack` a cada evento y los
disparos de Ajustes › Flujo pueden ser de la fuente `ia-flow`. Si `PULSE_IAFLOW_HOME` mueve la carpeta, hay
que exportar también `PULSE_IAFLOW_SOCK` para pulse-githubd: el manifiesto no interpola.

`seen { hours }` contesta cuántas veces salió cada evento en ese período (`{ hours, events: [{ type, count }] }`,
docs/plugins.md de pulse-term, «La cuenta de cada evento»): «Cuándo pasa» de Ajustes › Flujo pide la semana. Como
el diario guarda pocas horas, la cuenta va aparte, en `counts.json` (`0600`): un número por día y tipo, 8 días, sin
nada del payload. `hours` de la respuesta no pasa de lo que lleva contando.

## Probar

`bun run test:pulse-iaflow` (lo corre `bun run check`). Todo contra un runner falso
(`test/fake-runner.ts`, HTTP + SSE) y un pulse-termd propio en un socket de `/tmp`: el de mentira
siempre y, si PulseTerm.app está instalado (o `PULSE_TERMD` apunta a uno), también el de verdad.
Nunca contra el runner de producción ni el pulse-termd de Julián: un pulse-termd de prueba se levanta
siempre en un socket temporal (`pulse-termd --socket /tmp/…`, con `HOME` temporal), los tests borran
`PULSE_TERM_SOCK` de su entorno (dentro de un panel apunta al de Julián) y fallan si el socket que van a
usar es el de siempre (`~/Library/Application Support/pulse-term/term.sock`) o no está en `/tmp`. Nada de lo que se prueba toca sus paneles ni sus preguntas.
