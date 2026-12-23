# @ia-flow/slack-tools

Las `Action` de Slack que un agente pide por id — puente entre `@ia-flow/slack-api` y
`@ia-flow/agent-engine`:

| Action | Qué hace |
| --- | --- |
| `slack_read_thread` | El hilo completo desde el link de cualquiera de sus mensajes |
| `slack_channel_history` | Los últimos mensajes de un canal |
| `slack_publish_home` | Publica la pestaña Home de una persona (`views.publish`): `user` y `blocks` (Block Kit, 1–100); escribe |
| `slack_post_message` | Publica en un canal o un hilo (escribe: necesita `allowWrite`). Con `blocks` (Block Kit, o su JSON desde una plantilla), botones (`button`) o menús (`static_select`); los `action_id` que empiezan con `ia-flow.` son del runner y se rechazan. Con `origin` (en el runner, `options: { onlyOrigin: true }`), sólo en el hilo o el DM de donde vino el pedido. Al publicar en un hilo, saca la 👀 que haya puesto `slack_set_status` |
| `slack_update_message` | Reemplaza un mensaje del bot (`chat.update`): `channel`, `ts`, `text`, `blocks?`. Sin `blocks` le saca los botones. Con `origin` (`options: { onlyOrigin: true }`), sólo el mensaje del botón que se tocó (`slack.action`); con `protectedMessage`, nunca los que no le tocan (en el runner, los de una propuesta); escribe |
| `slack_set_status` | Muestra que la app trabaja en un hilo (`assistant.threads.setStatus`, el «… is working» nativo; `assistant:write`): `channel`, `thread_ts` (o `message_ts`, si el mensaje es la raíz: un DM, una mención suelta), `status`, `loading_messages?`. Slack lo saca solo cuando la app publica en el hilo; `status: ''` lo saca a mano. Si Slack lo rechaza, pone 👀 en el mensaje (`reactions:write`) y la saca `slack_post_message` o `status: ''`; escribe |

**Cómo se usa `slack_set_status`** en una pipeline sobre `slack.message`: el primer paso lo pone y,
como Slack lo saca solo al contestar, sólo hay que limpiarlo donde se termina SIN contestar (el
`onError`, una salida que no responde). `{{threadTs}}` viene vacío en un DM o una mención suelta: la
action usa `message_ts`.

```yaml
do:
  - action: slack_set_status
    with: { channel: '{{channel}}', thread_ts: '{{threadTs}}', message_ts: '{{ts}}', status: 'está pensando…' }
  - agent: codi                # contesta con slack_post_message: el estado se va solo
onError:
  to:
    - action: slack_set_status
      with: { channel: '{{channel}}', thread_ts: '{{threadTs}}', message_ts: '{{ts}}', status: '' }
outcomes:
  codi.not_actionable:          # una salida que no contesta: limpiar a mano
    - action: slack_set_status
      with: { channel: '{{channel}}', thread_ts: '{{threadTs}}', message_ts: '{{ts}}', status: '' }
```

La 👀 de respaldo se recuerda en memoria del runner: un reinicio con una puesta la deja huérfana
en el mensaje, y eso no rompe nada.

`request_slack_review` no vive acá: cruza el PR, su CI y el body del issue (GitHub), así que es
una action de runner-v2 (`src/actions/builtin/slack.ts`).
