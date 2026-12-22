# @ia-flow/slack-api

Cliente delgado de la Web API de Slack con un bot token (`xoxb-…`), sin SDK y con `fetch`
inyectable. Standalone: no depende del engine.

- `SlackClient({ token })` — `postMessage` (en un canal o un hilo, con `blocks` opcionales),
  `updateMessage` (`chat.update`: sin `blocks`, le saca los que tenía), `postEphemeral` (lo ve una
  sola persona), `teamId` (el workspace del bot, de `auth.test`), `permalink`, `replies`,
  `history`, `userName` (cacheado). `enabled` dice si hay token; sin él, cada llamada tira
  diciendo que falta `SLACK_BOT_TOKEN`. Un `ok: false` de Slack tira con su `error`.
- `respondToSlackAction` — contestar un clic por su `response_url` (un efímero, o reemplazar el
  mensaje). Sólo le pega a `https://hooks.slack.com` (`isSlackResponseUrl`), con timeout y sin
  seguir redirects, y nunca pone la URL en un error: es un secreto de un solo uso.
- `parseSlackPermalink` / `threadTsOf` — de un link de mensaje a canal + `ts` (y el del hilo).
- `review.ts` — el pedido de review, puro: a quién taguear y en qué canal
  (`resolveSlackReviewTarget`, repo sobre proyecto campo por campo), por qué no se puede
  (`slackReviewBlockedReason`) y el texto (`buildSlackReviewMessage`, primer pedido o re-review).

Scopes: `chat:write`; `reactions:write` para el acuse (`addReaction`/`removeReaction`); `channels:history`/`groups:history` para leer; `users:read` para nombres.
