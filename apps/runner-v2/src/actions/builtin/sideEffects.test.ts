/**
 * El `sideEffects` de cada action que trae el runner, fijo: un subagente hereda de su padre sólo
 * las `none` (`delegate/subagentAgent.ts`), así que una tool nueva que escribe o propone y se
 * declara de lectura tiene que romper acá, no llegar callada a un subagente.
 */
import { describe, expect, it } from 'bun:test'
import type { Action } from '@ia-flow/agent-engine'
import type { ActionContext } from '../defineAction.js'
import { BUILTIN_ACTIONS } from './index.js'

/** Servicios de mentira: cualquier propiedad es otro de mentira, y llamarlo también. */
function stub(): unknown {
  const fn = () => stub()
  return new Proxy(fn, { get: (_target, key) => (key === 'then' ? undefined : stub()) })
}

/** Las `options` que una builtin exige para armarse; las demás, ninguna. */
const OPTIONS: Record<string, Record<string, unknown>> = {
  propose_improvement: { config: 'acme/config', engine: 'acme/engine' },
}

function sideEffectsOfBuiltins(): Record<string, string> {
  const ctx = (id: string) =>
    ({
      sourceId: 'acme',
      agentId: 'assistant',
      options: OPTIONS[id] ?? {},
      project: stub(),
      projects: () => [],
      services: stub(),
    }) as unknown as ActionContext
  const out: Record<string, string> = {}
  for (const definition of BUILTIN_ACTIONS) {
    if (definition.kind !== 'action') continue
    for (const action of [definition.create(ctx(definition.id))].flat() as Action[]) {
      out[action.id] = action.sideEffects
    }
  }
  return out
}

/** Leen: un subagente las hereda si su padre las tiene. */
const NONE = [
  'assistant_explain_trigger',
  'assistant_get_config',
  'assistant_get_task',
  'assistant_get_trace',
  'assistant_list_board',
  'assistant_list_tasks',
  'assistant_recent_events',
  'assistant_runner_status',
  'assistant_search_traces',
  'check_pr_mergeable',
  'fs_grep',
  'git_blame',
  'git_diff',
  'git_log',
  'git_ls_files',
  'git_show',
  'fs_list',
  'fs_read',
  'list_improvements',
  'list_sub_issues_brief',
  'pr_checks',
  'resolve_task',
  // Sin `write` en sus options, el hijo sólo lee (fs_read/fs_list/fs_grep); con `write`, declara
  // 'write'. Igual un subagente nunca la hereda (`NEVER`).
  'run_agent',
  'slack_channel_history',
  'slack_read_thread',
  'view_image',
]

/** Proponen algo que una persona confirma: un subagente no las hereda. */
const PROPOSE = [
  'assistant_add_improvement',
  'assistant_draft_issue',
  'assistant_propose_action',
  'assistant_propose_add_to_board',
  'assistant_propose_issue',
  'assistant_propose_labels',
  'assistant_propose_move',
  'assistant_revise_improvement',
  'propose_improvement',
]

/** Escriben: un subagente no las hereda. */
const WRITE = [
  'add_sub_issue',
  'add_to_project',
  'approve_pull_request',
  'bash_run',
  'cleanup_workspace',
  'create_github_issue',
  'dismiss_pull_request_approval',
  'ensure_pull_request',
  'fs_edit',
  'fs_write',
  'link_branch',
  'mark_blocked_by',
  'merge_pr',
  'post_comment',
  'post_notice',
  'post_user_comment',
  'publish_branch',
  'react_to_comment',
  'redispatch_task',
  'remove_blocked_by',
  'reply_pr_review_thread',
  'request_changes_pull_request',
  'request_pr_reviewers',
  'request_slack_review',
  'rerun_review',
  'reset_runs',
  'resolve_pr_review_thread',
  'retarget_pr',
  'review_pull_request',
  'slack_confirm_proposal',
  'slack_post_message',
  'slack_publish_home',
  'slack_set_status',
  'slack_update_message',
  'stop_agent',
  'update_issue',
  'update_issue_body',
  'workspace_reset',
]

describe('builtin actions: what each one declares it does', () => {
  it('pins sideEffects of every builtin', () => {
    const expected = Object.fromEntries([
      ...NONE.map((id) => [id, 'none']),
      ...PROPOSE.map((id) => [id, 'propose']),
      ...WRITE.map((id) => [id, 'write']),
    ])
    expect(sideEffectsOfBuiltins()).toEqual(expected)
  })
})
