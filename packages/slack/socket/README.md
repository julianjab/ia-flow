# @ia-flow/slack-socket

Slack por **Socket Mode**: el runner abre una conexión WebSocket hacia Slack con un app token, así
que no necesita una URL pública ni verificar firmas. Standalone (no importa nada del monorepo),
sin SDK; `fetch` y `WebSocket` son inyectables, así que sus tests no tocan la red.

## Uso

```ts
import { SlackSocketClient, stripMention } from '@ia-flow/slack-socket'

const socket = new SlackSocketClient({
  appToken: () => process.env.SLACK_APP_TOKEN, // `xapp-…`, scope `connections:write`
  botUserId: 'U0BOT', // sus propios mensajes se descartan
  onEvent: async (event) => {
    // event.kind: 'app_mention' | 'message'
    // event.user / channel / ts / threadTs / isThreadReply / mentions / isDm
    console.log(stripMention(event.text, 'U0BOT'))
  },
  // Opcional: alguien abrió la pestaña Home de la app (para publicarle su vista).
  onHomeOpened: async ({ user }) => console.log(`home de ${user}`),
  // Opcional: un clic en un botón o un menú de un mensaje (`block_actions`).
  onAction: async ({ actionId, value, user, channel, messageTs }) => console.log(actionId, value),
  log: console.log,
})
if (socket.enabled) await socket.start() // resuelve con el `hello` de Slack
// …
socket.stop()
```

## Qué garantiza

- **Ack inmediato** de cada envelope (Slack reintenta lo que no se confirma en 3 s).
- **Una entrega por mensaje**: Slack manda `app_mention` Y `message` para la misma mención, y repite
  el evento si reintenta — se deduplica por `event_id` y por `canal:ts`.
- **Personas, y bots sólo en hilos**: de otros bots (`bot_id`) pasan únicamente las respuestas
  dentro de un hilo —los reviewers son agentes y contestan en el hilo del pedido— marcadas con
  `fromBot`. Se descartan los editados o borrados (`subtype`) y los del propio bot (`botUserId`),
  para que lo que el agente publique no lo despierte.
- **Reconexión sola** cuando Slack cierra la conexión (`disconnect`, cada pocas horas) o se cae, con
  espera creciente (1 s → 30 s). `start()` tira si la PRIMERA conexión no se puede abrir.
- **Mensajes directos**: un mensaje en el DM con el bot llega como cualquier otro, con `isDm: true`.
- **Las pestañas de la app**: cada `app_home_opened` va a `onHomeOpened` (una vez por evento) con
  su `tab` (`home` o `messages`, que también lo dispara); cuál le interesa lo decide quien lo
  recibe. Sin `onHomeOpened`, nada.
- **Los clics**: cada sobre `interactive` de tipo `block_actions` sobre un MENSAJE (`button` o
  `static_select`, `parseSlackBlockActions`) va a `onAction` una vez por clic (dedupe por usuario,
  `action_id` y `action_ts`: Slack repite el sobre si el ack no llega a tiempo). Trae `actionId`,
  `value` (el del botón o el de la opción elegida), `user`, `channel`, `messageTs`, `threadTs`,
  `actionTs`, `isDm`, `responseUrl` y `triggerId`. El `responseUrl` es un secreto de un solo uso:
  no lo loguees. Los clics del propio bot y los de un modal o de la Home se descartan. Sin
  `onAction`, el sobre recibe el ack y nada más.
- Un `onEvent`, `onHomeOpened` u `onAction` que tira se loguea y no corta la conexión.

## Configuración en Slack

1. *Socket Mode* activado y un app-level token con `connections:write` (`SLACK_APP_TOKEN`).
2. Eventos suscritos: `app_mention`, y `message.channels` / `message.groups` para las respuestas
   dentro de un hilo. Para los DMs, `message.im` (scope `im:history`) y la pestaña Mensajes
   habilitada; para la Home, `app_home_opened` y la pestaña Home habilitada.
3. Para los botones, *Interactivity & Shortcuts* prendido: con Socket Mode no pide Request URL y
   los clics llegan por la misma conexión.
4. El bot invitado al canal.

Publicar sigue siendo del bot token: `@ia-flow/slack-api`.

## Tests

`bun run --filter @ia-flow/slack-socket test` (Vitest, en `src/**/tests/`).
