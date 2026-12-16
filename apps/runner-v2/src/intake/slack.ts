/**
 * De un `slack.message` a la task a la que contesta — el `locate` de Slack. Sólo cuenta la
 * RESPUESTA dentro de un hilo de este runner: uno que abrió su bot (`request_slack_review`, que
 * siempre escribe el issue `owner/repo#N` y la URL del PR en el mensaje raíz) o uno cuyo mensaje
 * raíz menciona a su bot y nombra un issue o un PR. La task sale del propio hilo. Si falta el issue, `resolve_task`
 * llega a él por el PR, igual que con el comentario de un PR. Se lee el hilo en vez de buscar el
 * link en los issues porque la búsqueda de GitHub llega tarde (un índice con minutos de retraso) y
 * esto es determinista: sin modelo, sin costo y sin errores de interpretación.
 *
 * La respuesta se vuelve un `issue_comment`: desde ahí la atienden las mismas pipelines que un
 * comentario humano en GitHub (`50-comment.yaml`: el gate `whenText`, la columna, `ifQueued`, los
 * `injects` del agente que ya corre), sin una pipeline aparte.
 */

import type { Location } from '@ia-flow/github-webhook'
import { githubLoginOf, type SlackUserDirectory } from '@ia-flow/slack-api'

type Raw = Record<string, unknown>

/** El mensaje que abrió un hilo. */
export interface SlackThreadRoot {
  text: string
  /** Lo publicó un bot (no una persona). */
  fromBot: boolean
  /** Lo publicó ESTE runner (su `request_slack_review`). */
  fromSelf?: boolean
  /** Menciona al bot de este runner (`<@id>`). */
  mentionsSelf?: boolean
  author?: string
}

/** Lo que necesita de Slack: el mensaje raíz de un hilo, su link y el nombre de alguien. */
export interface SlackThreadPort {
  rootOf(channel: string, threadTs: string): Promise<SlackThreadRoot | undefined>
  permalink(channel: string, ts: string): Promise<string>
  userName(userId: string): Promise<string>
}

export interface SlackLocateDeps {
  threads: SlackThreadPort
  /** `slack.users` de runner.yaml: login de GitHub → usuario de Slack. */
  users?: SlackUserDirectory
}

const PR_URL = /github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/
const ISSUE_REF = /(?<![\w/.-])([\w.-]+)\/([\w.-]+)#(\d+)/

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** Lo que se le dice al agente para que conteste donde se lo pidieron: va en `{{replyInstructions}}`
 *  de los briefs de `50-comment.yaml` (vacío para un comentario de GitHub). */
export function replyInstructions(channel: string, thread: string): string {
  return `Este pedido llegó por Slack, en el hilo ${thread}. Al terminar, contestá en ese hilo con \`slack_post_message\` (channel: \`${channel}\`, thread: \`${thread}\`) contando qué cambiaste, o por qué no pudiste.`
}

/**
 * Por qué la respuesta de un bot (un agente reviewer) no cuenta, o `undefined` si cuenta. Sólo en
 * un hilo que abrió ESTE runner: en el canal de agentes los bots conversan entre sí en hilos que
 * también linkean PRs, y cada uno de esos mensajes no puede volverse un comentario de la task. Y
 * nunca la del mismo bot que abrió el hilo (el runner contestándose: un bucle).
 */
function botReplySkip(
  fromBot: boolean,
  root: { fromSelf?: boolean; author?: string },
  author: string,
): string | undefined {
  if (!fromBot) return undefined
  if (root.fromSelf !== true) return 'la respuesta de un bot en un hilo que no abrió este runner'
  if (root.author !== undefined && root.author === author) {
    return 'la respuesta del mismo bot que abrió el hilo'
  }
  return undefined
}

/**
 * Por qué el hilo no es de este runner, o `undefined` si lo es: lo abrió él, o el mensaje que lo
 * abrió lo menciona. El hilo que abrió otro bot (otro agente, un bot viejo) y no lo nombra no
 * cuenta, aunque linkee un issue: no es una conversación con el runner.
 */
function foreignThreadSkip(root: SlackThreadRoot | undefined): string | undefined {
  if (!root) return 'el hilo no es un pedido del bot'
  if (root.fromSelf === true || root.mentionsSelf === true) return undefined
  return 'el hilo no lo abrió este runner ni lo menciona'
}

export async function locateSlack(raw: Raw, deps: SlackLocateDeps): Promise<Location> {
  const channel = text(raw.channel)
  const threadTs = text(raw.threadTs)
  const ts = text(raw.ts)
  const author = text(raw.author)
  const body = text(raw.text)
  if (raw.isThreadReply !== true || !channel || !threadTs || !ts || !author || !body) {
    return { skip: 'slack.message no es la respuesta de un hilo' }
  }
  const root = await deps.threads.rootOf(channel, threadTs)
  const foreign = foreignThreadSkip(root)
  if (foreign !== undefined || root === undefined) {
    return { skip: foreign ?? 'el hilo no es un pedido del bot' }
  }
  const botSkip = botReplySkip(raw.fromBot === true, root, author)
  if (botSkip) return { skip: botSkip }
  const pr = PR_URL.exec(root.text)
  const issue = ISSUE_REF.exec(root.text)
  if (!pr && !issue) return { skip: 'el mensaje que abrió el hilo no trae un issue ni un PR' }
  // El repo sale del issue o, sin él, del PR.
  const [, owner, repo] = (issue ?? pr) as unknown as [string, string, string]
  const prNumber = pr ? Number(pr[3]) : undefined
  const thread = await deps.threads.permalink(channel, threadTs)
  const name = githubLoginOf(author, deps.users) ?? (await deps.threads.userName(author))
  return {
    owner,
    repo,
    // Con el issue en el hilo, ya está; si no, el PR dice cuál implementa (rama o `Closes #n`).
    ...(issue ? { number: Number(issue[3]) } : {}),
    ...(prNumber !== undefined ? { pr: prNumber } : {}),
    ...(!issue && prNumber !== undefined ? { inspect: prNumber } : {}),
    emit: 'issue_comment',
    extra: {
      action: 'created',
      source: 'slack',
      slack: { channel, threadTs, thread },
      replyInstructions: replyInstructions(channel, thread),
    },
    comment: { body, author: name, id: Number(ts.replace('.', '')) },
  }
}
