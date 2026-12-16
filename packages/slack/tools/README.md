# @ia-flow/slack-tools

Las `Action` de Slack que un agente pide por id — puente entre `@ia-flow/slack-api` y
`@ia-flow/agent-engine`:

| Action | Qué hace |
| --- | --- |
| `slack_read_thread` | El hilo completo desde el link de cualquiera de sus mensajes |
| `slack_channel_history` | Los últimos mensajes de un canal |
| `slack_publish_home` | Publica la pestaña Home de una persona (`views.publish`): `user` y `blocks` (Block Kit, 1–100); escribe |
| `slack_post_message` | Publica en un canal o un hilo (escribe: necesita `allowWrite`). Con `origin` (en el runner, `options: { onlyOrigin: true }`), sólo en el hilo o el DM de donde vino el pedido |

`request_slack_review` no vive acá: cruza el PR, su CI y el body del issue (GitHub), así que es
una action de runner-v2 (`src/actions/builtin/slack.ts`).
