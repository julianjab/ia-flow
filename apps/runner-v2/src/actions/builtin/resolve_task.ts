/**
 * `resolve_task`: el intake. De un webhook crudo de GitHub al evento de su task, en el proyecto que
 * le toca (ver `src/intake/ResolveTaskAction.ts`). Es global: decide de qué proyecto es el evento.
 */

import { GithubTaskReader } from '@ia-flow/github-tools'
import type { Board } from '../../board/Board.js'
import { ResolveTaskAction } from '../../intake/ResolveTaskAction.js'
import { defineAction } from '../defineAction.js'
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

export default defineAction({
  id: 'resolve_task',
  create: (ctx) =>
    new ResolveTaskAction(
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
          ...(project.installationId !== undefined
            ? { installationId: project.installationId }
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
            return {
              text: root.text ?? '',
              fromBot: root.bot_id !== undefined || (botId !== undefined && root.user === botId),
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
    ),
})
