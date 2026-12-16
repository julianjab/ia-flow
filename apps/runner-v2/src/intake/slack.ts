/**
 * De un `slack.message` a la task de la que habla — el `locate` de Slack. Sólo UBICA la task: el
 * mensaje que abrió el hilo (o el propio mensaje, si no es una respuesta) tiene que nombrar un issue
 * (`owner/repo#N`) o la URL de un PR —`request_slack_review` los escribe siempre—; sin eso no hay
 * task. Si falta el issue, `resolve_task` llega a él por el PR, igual que con el comentario de un PR.
 * Se lee el hilo en vez de buscar el link en los issues porque la búsqueda de GitHub llega tarde
 * (un índice con minutos de retraso) y esto es determinista: sin modelo, sin costo y sin errores de
 * interpretación.
 *
 * QUÉ mensajes cuentan no lo decide el código: el evento lleva los hechos en `slack.*` (si es una
 * respuesta de hilo, si el autor es un bot, si menciona al runner, quién abrió el hilo) y lo decide
 * la config, con el `when` de su pipeline sobre `slack.message` (los mismos hechos están en el
 * crudo: `authorIsBot`, `root`, …) o el de `resolve_task`.
 *
 * El mensaje se vuelve un `issue_comment`: desde ahí lo atienden las mismas pipelines que un
 * comentario humano en GitHub (el gate `whenText`, la columna, `ifQueued`, los `injects` del agente
 * que ya corre), sin una pipeline aparte.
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
  /** Su autor (el id de Slack). */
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

/** El raíz que trae el `slack.message` (`root`), si lo trae con su texto. */
function rootIn(raw: Raw): SlackThreadRoot | undefined {
  const root = raw.root as Partial<SlackThreadRoot> | undefined
  if (typeof root !== 'object' || root === null || typeof root.text !== 'string') return undefined
  return { ...root, text: root.text, fromBot: root.fromBot === true }
}

export async function locateSlack(raw: Raw, deps: SlackLocateDeps): Promise<Location> {
  const channel = text(raw.channel)
  const ts = text(raw.ts)
  const author = text(raw.author)
  const body = text(raw.text)
  if (!channel || !ts || !author || !body) {
    return { skip: 'slack.message sin canal, ts, autor o texto' }
  }
  const isThreadReply = raw.isThreadReply === true
  const threadTs = isThreadReply ? text(raw.threadTs) : undefined
  if (isThreadReply && !threadTs) return { skip: 'una respuesta de hilo sin threadTs' }
  // El raíz ya viene en el evento (lo lee el ingreso); un evento sin él (uno viejo, un replay) lo
  // pide a Slack.
  const root = threadTs
    ? (rootIn(raw) ?? (await deps.threads.rootOf(channel, threadTs)))
    : undefined
  if (threadTs && !root) return { skip: 'no se pudo leer el mensaje que abrió el hilo' }
  // La task sale del mensaje que abrió el hilo o, fuera de un hilo, del propio mensaje.
  const source = root?.text ?? body
  const pr = PR_URL.exec(source)
  const issue = ISSUE_REF.exec(source)
  if (!pr && !issue) {
    return {
      skip: root
        ? 'el mensaje que abrió el hilo no trae un issue ni un PR'
        : 'el mensaje no trae un issue ni un PR',
    }
  }
  // El repo sale del issue o, sin él, del PR.
  const [, owner, repo] = (issue ?? pr) as unknown as [string, string, string]
  const prNumber = pr ? Number(pr[3]) : undefined
  // Fuera de un hilo, la respuesta del agente abre uno bajo el mensaje.
  const threadOf = threadTs ?? ts
  const thread = await deps.threads.permalink(channel, threadOf)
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
      // `ts`: el mensaje mismo, para reaccionarle (el acuse 👀/⏳). El resto, los hechos con los
      // que la config decide si lo toma (el `when` del intake).
      slack: {
        channel,
        threadTs: threadOf,
        thread,
        ts,
        isThreadReply,
        author,
        authorIsBot: raw.authorIsBot === true,
        mentionsSelf: raw.mentionsBot === true,
        ...(root
          ? {
              root: {
                fromBot: root.fromBot,
                fromSelf: root.fromSelf === true,
                mentionsSelf: root.mentionsSelf === true,
                ...(root.author ? { author: root.author } : {}),
              },
            }
          : {}),
      },
      replyInstructions: replyInstructions(channel, thread),
    },
    comment: { body, author: name, id: Number(ts.replace('.', '')) },
  }
}
