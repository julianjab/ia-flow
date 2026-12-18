import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  Capabilities,
  createEvent,
  EventBus,
  FunctionAction,
  type PipelineExecutionContext,
} from '@ia-flow/agent-engine'
import { describe, expect, it, vi } from 'vitest'
import {
  CleanupWorkspaceAction,
  PublishBranchAction,
  ResetWorkspaceAction,
  readOnlyActionsAt,
  WorkspaceSession,
  type WorkspaceTarget,
  withReapedBackground,
  workspaceAction,
} from '../actions/index.js'
import type { WorkspaceManager } from '../WorkspaceManager.js'

const dir = mkdtempSync(join(tmpdir(), 'ws-actions-'))
writeFileSync(join(dir, 'a.txt'), 'hola\n')
writeFileSync(join(dir, 'big.txt'), 'x'.repeat(20_000))

const target: WorkspaceTarget = {
  task: { id: 'o/r#7', issueNumber: 7 },
  repo: { name: 'r', githubOwner: 'o', githubRepo: 'r' },
  branch: 'ia-flow/7',
}

/** Un manager de mentira: registra qué le piden y devuelve `dir`. */
function fakeManager() {
  return {
    ensureLocalClone: vi.fn(async () => '/repos/o/r'),
    getOrCreateWorktree: vi.fn(async () => ({ path: dir, branch: 'ia-flow/7' })),
    getOrCreateLaneWorktree: vi.fn(async (_task: unknown, _repo: string, lane: string) => ({
      path: `${dir}--${lane}`,
      branch: 'ia-flow/7',
    })),
    cleanupTerminalWorktree: vi.fn(async () => {}),
    resetWorktree: vi.fn(async () => dir),
  }
}

const run = (): PipelineExecutionContext => ({
  event: createEvent('pull_request', {}),
  steps: {},
  bus: new EventBus(),
  pipelineId: 'review',
})

function session(manager = fakeManager()) {
  return {
    manager,
    session: new WorkspaceSession(manager as unknown as WorkspaceManager, () => target),
  }
}

describe('WorkspaceSession', () => {
  it('prepares the worktree once per run, through the manager', async () => {
    const { manager, session: s } = session()
    const ctx = run()
    expect(await s.dirFor(ctx)).toBe(dir)
    await s.dirFor(ctx)
    expect(manager.ensureLocalClone).toHaveBeenCalledTimes(1)
    expect(manager.getOrCreateWorktree).toHaveBeenCalledWith(target.task, '/repos/o/r', {
      branch: 'ia-flow/7',
    })
    await s.dirFor(run())
    expect(manager.getOrCreateWorktree).toHaveBeenCalledTimes(2)
  })

  it('does not cache a failure: the next call retries', async () => {
    const manager = fakeManager()
    manager.ensureLocalClone.mockRejectedValueOnce(new Error('red caída'))
    const { session: s } = session(manager)
    const ctx = run()
    await expect(s.dirFor(ctx)).rejects.toThrow('red caída')
    expect(await s.dirFor(ctx)).toBe(dir)
  })

  it('cada carril de un grupo parallel tiene su worktree; el mismo carril lo reusa', async () => {
    const { manager, session: s } = session()
    const ctx = run()
    const reviewer = { ...ctx, lane: 'reviewer' }
    const e2e = { ...ctx, lane: 'e2e' }
    expect(await s.dirFor(reviewer)).toBe(`${dir}--reviewer`)
    expect(await s.dirFor(e2e)).toBe(`${dir}--e2e`)
    await s.dirFor(reviewer)
    expect(manager.getOrCreateLaneWorktree).toHaveBeenCalledTimes(2)
    expect(manager.getOrCreateLaneWorktree).toHaveBeenCalledWith(target.task, '/repos/o/r', 'e2e', {
      branch: 'ia-flow/7',
    })
    // Sin carril, el de la task: un paso fuera del grupo no se mezcla con los carriles.
    expect(await s.dirFor(ctx)).toBe(dir)
  })

  it('el aviso de dependencias sale una vez por corrida, en la primera tool de disco', async () => {
    const manager = fakeManager()
    manager.getOrCreateWorktree.mockResolvedValue({
      path: dir,
      branch: 'ia-flow/7',
      dependencies: { kind: 'missing', lockfile: 'yarn.lock', reason: 'sin hermanos' },
    } as never)
    const { session: s } = session(manager)
    const ctx = run()
    expect(await s.takeNotice(ctx)).toBeUndefined() // todavía no armó nada
    const read = workspaceAction('fs_list', s)
    expect(await read.execute({ path: '.' }, ctx)).toContain('sin node_modules (sin hermanos)')
    expect(await read.execute({ path: '.' }, ctx)).not.toContain('node_modules')
    expect(await s.takeNotice(ctx)).toBeUndefined()
  })
})

describe('workspaceAction', () => {
  it('runs the real fs tool over the run worktree, under the same name', async () => {
    const { session: s } = session()
    const read = workspaceAction('fs_read', s)
    // De workspace: un provider nativo (el CLI) no la recibe — tiene su `Read`.
    expect(read).toMatchObject({ id: 'fs_read', sideEffects: 'none', workspace: true })
    expect(await read.run(run(), { path: 'a.txt' })).toContain('hola')
  })

  it('fs_read focuses a big file with the fileFocus capability of the run', async () => {
    const { session: s } = session()
    const read = workspaceAction('fs_read', s)
    const seen: unknown[] = []
    const capabilities = new Capabilities(
      {
        fileFocus: new FunctionAction({
          fn: (ctx) => {
            seen.push(ctx.event.payload)
            return { text: '## lines 1-1\nxxx' }
          },
        }),
      },
      new EventBus(),
    )

    const result = await read.asTool({ ...run(), capabilities }).handler({
      path: 'big.txt',
      focus: 'el principio',
    })

    expect(result).toMatch(/## lines 1-1\nxxx$/)
    expect(seen).toMatchObject([{ path: 'big.txt', focus: 'el principio' }])
  })

  it('bash_run writes, and enforces the policy it was given', async () => {
    const { session: s } = session()
    const bash = workspaceAction('bash_run', s, { allow: ['git status *'], deny: [] })
    expect(bash.sideEffects).toBe('write')
    await expect(bash.run(run(), { command: 'git fetch origin' })).rejects.toThrow()
  })

  it('hands bash_run the git credential it was given (network git only)', async () => {
    const { session: s } = session()
    const credential = vi.fn(async () => 'tok')
    const bash = workspaceAction('bash_run', s, { deny: [] }, { gitCredential: credential })
    // `git ls-remote` contra un remote inexistente falla, pero antes pide la credencial.
    await bash.run(run(), { command: 'git ls-remote nope' })
    expect(credential).toHaveBeenCalled()
    await bash.run(run(), { command: 'git status' })
    expect(credential).toHaveBeenCalledTimes(1)
  })

  it('hands the git credential the run of the command (to pick it by the task repo)', async () => {
    const { session: s } = session()
    const credential = vi.fn(async (_ctx?: PipelineExecutionContext) => 'tok')
    const bash = workspaceAction('bash_run', s, { deny: [] }, { gitCredential: credential })
    const ctx = run()
    await bash.run(ctx, { command: 'git ls-remote nope' })
    expect(credential.mock.calls[0]?.[0]?.event).toBe(ctx.event)
  })

  it('rejects names that are not disk tools', () => {
    expect(() => workspaceAction('review_pull_request', session().session)).toThrow(
      /no es una tool de disco/,
    )
  })
})

describe('CleanupWorkspaceAction', () => {
  it('does nothing when no tool asked for a workspace in the run', async () => {
    const { manager, session: s } = session()
    expect(await new CleanupWorkspaceAction(s).run(run(), {})).toMatch(/nada que limpiar/)
    expect(manager.cleanupTerminalWorktree).not.toHaveBeenCalled()
  })

  it("hands the run's worktree to the manager's guarded cleanup", async () => {
    const { manager, session: s } = session()
    const ctx = run()
    await s.dirFor(ctx)
    await new CleanupWorkspaceAction(s).run(ctx, {})
    expect(manager.cleanupTerminalWorktree).toHaveBeenCalledWith(
      target.task,
      '/repos/o/r',
      'ia-flow/7',
      dir,
    )
  })
})

describe('ResetWorkspaceAction', () => {
  it('recreates the run worktree on the same task and branch, and writes', async () => {
    const { manager, session: s } = session()
    const reset = new ResetWorkspaceAction(s)
    expect(reset.sideEffects).toBe('write')

    const result = await reset.run(run(), { reason: 'rompí el lockfile' })

    expect(manager.resetWorktree).toHaveBeenCalledWith('o/r#7', '/repos/o/r', {
      task: target.task,
      branch: 'ia-flow/7',
    })
    expect(result).toBe(`Worktree recreado en ${dir} (branch ia-flow/7): rompí el lockfile`)
  })
})

describe('readOnlyActionsAt', () => {
  it('reads, lists, greps and reads git of a fixed directory, without a session, and never writes', async () => {
    const actions = readOnlyActionsAt(dir)
    expect(actions.map((action) => [action.id, action.sideEffects])).toEqual([
      ['fs_read', 'none'],
      ['fs_list', 'none'],
      ['fs_grep', 'none'],
      ['git_log', 'none'],
      ['git_show', 'none'],
      ['git_diff', 'none'],
      ['git_blame', 'none'],
      ['git_ls_files', 'none'],
    ])
    const read = actions.find((action) => action.id === 'fs_read')
    expect(await read?.asTool(run()).handler({ path: 'a.txt' })).toContain('hola')
  })

  it('stays inside the directory', async () => {
    const read = readOnlyActionsAt(dir).find((action) => action.id === 'fs_read')
    await expect(read?.asTool(run()).handler({ path: '../../etc/passwd' })).rejects.toThrow()
  })
})

describe('WorkspaceSession: writes on one worktree', () => {
  it('with a writer subagent, withWriteLock runs one write at a time, and releases on a failure', async () => {
    const { session: s } = session()
    const release = s.claimWriter(dir)
    let running = 0
    let max = 0
    const slow =
      (fail = false) =>
      async () => {
        running++
        max = Math.max(max, running)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running--
        if (fail) throw new Error('falló')
        return 'ok'
      }
    const results = await Promise.allSettled([
      s.withWriteLock(dir, slow()),
      s.withWriteLock(dir, slow(true)),
      s.withWriteLock(dir, slow()),
    ])
    expect(max).toBe(1)
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled'])
    release?.()
    // Otro worktree no espera.
    await expect(s.withWriteLock(`${dir}-other`, slow())).resolves.toBe('ok')
  })

  it('without a writer subagent, writes do not wait for each other (a long bash_run does not block fs_write)', async () => {
    const { session: s } = session()
    let running = 0
    let max = 0
    const slow = (ms: number) => async () => {
      running++
      max = Math.max(max, running)
      await new Promise((resolve) => setTimeout(resolve, ms))
      running--
    }
    await Promise.all([s.withWriteLock(dir, slow(30)), s.withWriteLock(dir, slow(5))])
    expect(max).toBe(2)
  })

  it('a write that a writer claims after waits for the ones already running', async () => {
    const { session: s } = session()
    const order: string[] = []
    const long = s.withWriteLock(dir, async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      order.push('padre')
    })
    const release = s.claimWriter(dir)
    await s.withWriteLock(dir, async () => {
      order.push('subagente')
    })
    await long
    release?.()
    expect(order).toEqual(['padre', 'subagente'])
  })

  it('guard: in the run that registered it, before every dirFor and before publishing', async () => {
    const { session: s, manager } = session()
    const ctx = run()
    await s.dirFor(ctx)
    const check = vi.fn(async () => {})
    s.guard(dir, ctx, { check, refresh: async () => {} })
    await s.dirFor(ctx)
    await s.dirFor(ctx)
    expect(check).toHaveBeenCalledTimes(2)
    ;(manager as unknown as { publishBranch: unknown }).publishBranch = vi.fn(async () => ({
      status: 'pushed',
      commits: 1,
    }))
    await new PublishBranchAction(s).execute({}, ctx)
    expect(check).toHaveBeenCalledTimes(3)
    // Si encontró algo, la acción no sigue.
    check.mockRejectedValueOnce(new Error('lo protegido cambió'))
    await expect(s.dirFor(ctx)).rejects.toThrow(/lo protegido cambió/)
  })

  it('guard: the next run of the task checks once BEFORE syncing the worktree, then drops it', async () => {
    const { session: s, manager } = session()
    const first = run()
    await s.dirFor(first)
    const order: string[] = []
    s.guard(dir, first, {
      check: async () => {
        order.push('check')
      },
      refresh: async () => {},
    })
    manager.getOrCreateWorktree.mockImplementation(async () => {
      order.push('sync')
      return { path: dir, branch: 'ia-flow/7' }
    })
    await s.dirFor(run())
    expect(order).toEqual(['check', 'sync'])
    // Descartado: lo que traiga origin después no se revierte ni se vuelve a mirar.
    await s.dirFor(run())
    expect(order).toEqual(['check', 'sync', 'sync'])
  })

  it('noteWrite: a write of the agent refreshes the guard; one of a subagent (marked) does not', async () => {
    const { session: s } = session()
    const ctx = run()
    await s.dirFor(ctx)
    const refresh = vi.fn(async () => {})
    s.guard(dir, ctx, { check: async () => {}, refresh })
    const write = workspaceAction('fs_write', s)
    await write.execute({ path: 'del-padre.txt', content: 'a propósito' }, ctx)
    expect(refresh).toHaveBeenCalledTimes(1)
    await write.execute({ path: 'del-sub.txt', content: 'x' }, withReapedBackground(ctx))
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('withReapedBackground: the same run (same worktree), and its bash_run reaps the background', async () => {
    const { session: s } = session()
    const ctx = run()
    const marked = withReapedBackground(ctx)
    expect(marked.event).toBe(ctx.event)
    expect(await s.dirFor(marked)).toBe(await s.dirFor(ctx))
    const bash = workspaceAction('bash_run', s, { deny: [] })
    const marker = join(dir, 'bg-marker')
    await bash.execute(
      { command: `sh -c "(sleep 0.4; touch ${marker}) > /dev/null 2>&1 &"` },
      marked,
    )
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(existsSync(marker)).toBe(false)
  })

  it('claimWriter: one writer per worktree, without a queue; released once', () => {
    const { session: s } = session()
    const release = s.claimWriter(dir)
    expect(release).toBeTypeOf('function')
    expect(s.claimWriter(dir)).toBeUndefined()
    release?.()
    release?.()
    const again = s.claimWriter(dir)
    expect(again).toBeTypeOf('function')
    expect(s.claimWriter(dir)).toBeUndefined()
    again?.()
  })

  it('two parallel writes of the agent and a subagent that writes all finish: no deadlock', async () => {
    const { session: s } = session()
    const ctx = run()
    const write = workspaceAction('fs_write', s)
    // El padre pide en paralelo dos escrituras y delegar en un subagente que escribe.
    const subagent = async () => {
      const release = s.claimWriter(dir)
      if (!release) throw new Error('ocupado')
      try {
        return await write.execute({ path: 'sub.txt', content: 'del subagente' }, ctx)
      } finally {
        release()
      }
    }
    const all = await Promise.race([
      Promise.all([
        write.execute({ path: 'p1.txt', content: 'uno' }, ctx),
        subagent(),
        write.execute({ path: 'p2.txt', content: 'dos' }, ctx),
      ]),
      new Promise((_, reject) => setTimeout(() => reject(new Error('interbloqueo')), 2000)),
    ])
    expect(all).toHaveLength(3)
    expect(readFileSync(join(dir, 'sub.txt'), 'utf8')).toBe('del subagente')
  })
})
