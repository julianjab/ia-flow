import { Action } from '@ia-flow/agent-engine'
import type { SlackClient } from '@ia-flow/slack-api'
import { z } from 'zod'

const Input = z.strictObject({
  user: z.string().min(1).describe('El id de Slack de quien ve la pestaña (ej. U0ABC123).'),
  blocks: z
    .array(z.record(z.string(), z.unknown()))
    .min(1)
    .max(100)
    .describe('La vista entera, en Block Kit (hasta 100 bloques): reemplaza la anterior.'),
})

/** `slack_publish_home`: publica la pestaña Home de la app para una persona (`views.publish`).
 *  Qué mostrar lo arma quien la llama (`with: { user, blocks }`): esta action no sabe de tareas
 *  ni de bandejas. Escribe: un agente sólo la recibe con `allowWrite()`. */
export class SlackPublishHomeAction extends Action<typeof Input, string> {
  readonly description =
    'Publica la pestaña Home de la app de Slack para una persona: reemplaza la vista entera con los bloques de Block Kit que le pases.'
  readonly input = Input

  constructor(private readonly client: SlackClient) {
    super({ id: 'slack_publish_home' })
  }

  async execute(input: z.infer<typeof Input>): Promise<string> {
    await this.client.publishHome({ userId: input.user, blocks: input.blocks })
    return `Home de ${input.user} publicada (${input.blocks.length} bloques).`
  }
}
