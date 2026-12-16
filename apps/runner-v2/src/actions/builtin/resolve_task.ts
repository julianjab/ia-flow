/**
 * `resolve_task`: el intake. De un webhook crudo de GitHub al evento de su task, en el proyecto que
 * le toca (ver `src/intake/ResolveTaskAction.ts`). Es global: decide de qué proyecto es el evento.
 */

import { GithubTaskReader } from '@ia-flow/github-tools'
import type { Board } from '../../board/Board.js'
import { ResolveTaskAction } from '../../intake/ResolveTaskAction.js'
import { type ActionContext, defineAction } from '../defineAction.js'
import { repoPrompts, repoRefs, reposText } from './project.js'

/** Lo que el board del proyecto aporta al intake: cómo lee la card, cómo traduce sus webhooks y sus
 *  cards abiertas. */
function boardEvents(board: Board) {
  return {
    ...(board.intake ? { intake: board.intake } : {}),
    locate: board.locate,
    // `notifyRelatedMerged` busca entre las cards abiertas los PRDs que el merge deja viejos.
    cards: () => board.cards(),
  }
}

/** El lector de cada instalación (sin `githubFor`, ninguno: todos con el del intake). */
function installationReaders(ctx: ActionContext): (installationId: number) => GithubTaskReader {
  const readers = new Map<number, GithubTaskReader>()
  return (installationId) => {
    let reader = readers.get(installationId)
    if (!reader) {
      const client = ctx.services.githubFor?.(installationId) ?? ctx.services.github
      reader = new GithubTaskReader(client)
      readers.set(installationId, reader)
    }
    return reader
  }
}

export default defineAction({
  id: 'resolve_task',
  create: (ctx) => {
    const readerOf = installationReaders(ctx)
    return new ResolveTaskAction(
      () =>
        ctx.projects().map((project) => ({
          id: project.id,
          board: project.board,
          ...boardEvents(ctx.services.boards.of(project.id)),
          ...(project.branchPrefix ? { branchPrefix: project.branchPrefix } : {}),
          ...(project.stacking ? { stacking: project.stacking } : {}),
          repos: repoRefs(project),
          reposText: reposText(project),
          repoPrompts: repoPrompts(project),
          // Un ámbito de la App lee su task con el token de SU instalación.
          ...(project.installationId !== undefined
            ? { installationId: project.installationId, reader: readerOf(project.installationId) }
            : {}),
        })),
      new GithubTaskReader(ctx.services.github),
      {
        users: ctx.services.slackUsers,
        threads: {
          rootOf: async (channel, threadTs) => {
            const [root] = await ctx.services.slack.replies({ channel, ts: threadTs })
            if (!root) return undefined
            const botId = await ctx.services.slack.botUserId().catch(() => undefined)
            const fromSelf = botId !== undefined && root.user === botId
            const text = root.text ?? ''
            return {
              text,
              fromBot: root.bot_id !== undefined || fromSelf,
              fromSelf,
              mentionsSelf: botId !== undefined && text.includes(`<@${botId}>`),
              ...(root.user ? { author: root.user } : {}),
            }
          },
          permalink: (channel, ts) => ctx.services.slack.permalink(channel, ts),
          userName: (userId) => ctx.services.slack.userName(userId),
        },
      },
      ctx.services.userComments,
      ctx.services.localClaims,
      // `task.news`: lo que llegó desde la última corrida cerrada de la task.
      (ref) => ctx.services.tasks.lastRunAt(ref),
    )
  },
})
