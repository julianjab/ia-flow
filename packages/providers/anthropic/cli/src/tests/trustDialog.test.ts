import { describe, expect, it } from 'vitest'
import {
  acceptTrustDialog,
  dialogPath,
  isDialogFor,
  isTrustDialog,
  isTrustDialogOnNo,
} from '../sessions/trustDialog.js'

/** Lo que mostraba una sesión colgada (Claude Code 2.x) en el worktree de una task. */
const DIALOG = `Accessing workspace:

/Users/x/.local/state/ia-flow/runner/workspaces/worktrees/tienda-web/.worktrees/task-4218

Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If not, take a moment to review what's in this folder first.

Claude Code'll be able to read, edit, and execute files here.

Security guide

  No, exit
❯ Yes, I trust this folder

Enter to confirm · Esc to cancel`

/** La versión anterior del diálogo. */
const OLD_DIALOG = `Do you trust the files in this folder?

/Users/x/repo

❯ 1. Yes, proceed
  2. No, exit`

describe('the trust dialog', () => {
  it('is recognised in both versions, only with "Yes" selected', () => {
    expect(isTrustDialog(DIALOG)).toBe(true)
    expect(isTrustDialog(OLD_DIALOG)).toBe(true)
    expect(isTrustDialog(DIALOG.replace('  No, exit\n❯ Yes', '❯ No, exit\n  Yes'))).toBe(false)
    // La sesión ya trabajando, aunque hable de confiar en una carpeta, no es el diálogo.
    expect(isTrustDialog('> revisá si confiás en this folder\n⏺ Leyendo src/…')).toBe(false)
  })

  const watch = (screens: string[]) => {
    let i = 0
    const sent: string[] = []
    return {
      sent,
      watch: {
        capture: async () => screens[Math.min(i++, screens.length - 1)] as string,
        confirm: async () => {
          sent.push('Enter')
        },
        pollMs: 10,
        timeoutMs: 100,
        sleep: async () => {},
      },
    }
  }

  it('is accepted once when it shows up, even a moment after launching', async () => {
    const { sent, watch: w } = watch(['', '', DIALOG, DIALOG])
    expect(await acceptTrustDialog(w)).toBe(true)
    expect(sent).toEqual(['Enter'])
  })

  it('a session that opens straight into work is left alone until the watch ends', async () => {
    const { sent, watch: w } = watch(['⏺ Leyendo el issue…'])
    expect(await acceptTrustDialog(w)).toBe(false)
    expect(sent).toEqual([])
  })

  it('stops when the session is gone or closed', async () => {
    const gone = await acceptTrustDialog({
      capture: async () => {
        throw new Error("can't find session")
      },
      confirm: async () => {
        throw new Error('no debería')
      },
      sleep: async () => {},
    })
    expect(gone).toBe(false)
    const closed = new AbortController()
    closed.abort()
    const { sent, watch: w } = watch([DIALOG])
    expect(await acceptTrustDialog({ ...w, signal: closed.signal })).toBe(false)
    expect(sent).toEqual([])
  })
})

/** Claude Code 2.1.311: abre con "No, exit" marcado, y el panel corta la ruta al ancho. */
const WORKTREE =
  '/Users/alice/.local/state/ia-flow/host/host-workspaces/worktrees/shop-web/.worktrees/task-5172'
const ON_NO = `────────────────────────────────────────────────────────────────────────────────
 Accessing workspace:

 /Users/alice/.local/state/ia-flow/host/host-workspaces/worktrees/shop-w
 eb/.worktrees/task-5172

 Quick safety check: Is this a project you created or one you trust? (Like your
 own code, a well-known open source project, or work from your team). If not,
 take a moment to review what's in this folder first.

 Claude Code'll be able to read, edit, and execute files here.

 Security guide

 ❯ No, exit
   Yes, I trust this folder

 Enter to confirm · Esc to cancel`
const ON_YES = ON_NO.replace(' ❯ No, exit\n   Yes', '   No, exit\n ❯ Yes')

describe('the trust dialog that opens on "No, exit" (Claude Code 2.1.3xx)', () => {
  const keys = (screens: string[], extra: Record<string, unknown> = {}) => {
    let i = 0
    const sent: string[] = []
    const refused: string[] = []
    return {
      sent,
      refused,
      watch: {
        capture: async () => screens[Math.min(i++, screens.length - 1)] as string,
        confirm: async () => {
          sent.push('Enter')
        },
        down: async () => {
          sent.push('Down')
        },
        refuse: async (reason: string) => {
          refused.push(reason)
        },
        expectedPath: WORKTREE as string | string[],
        pollMs: 10,
        downRetryMs: 30,
        timeoutMs: 200,
        sleep: async () => {},
        ...extra,
      },
    }
  }

  it('reads the folder even when the panel wraps it', () => {
    expect(dialogPath(ON_NO)).toBe(WORKTREE)
    expect(isTrustDialogOnNo(ON_NO)).toBe(true)
    expect(isTrustDialog(ON_NO)).toBe(false)
    expect(isDialogFor(ON_NO, WORKTREE)).toBe(true)
    expect(isDialogFor(ON_NO, `${WORKTREE}/`)).toBe(true)
  })

  it('goes down to "Yes" and only then presses Enter', async () => {
    const { sent, refused, watch } = keys([ON_NO, ON_YES])
    expect(await acceptTrustDialog(watch)).toBe(true)
    expect(sent).toEqual(['Down', 'Enter'])
    expect(refused).toEqual([])
  })

  it('never presses Enter while "No" is selected (the key did nothing)', async () => {
    const { sent, refused, watch } = keys([ON_NO], { downRetryMs: 1_000 })
    expect(await acceptTrustDialog(watch)).toBe(false)
    // Una sola ↓ dentro de `downRetryMs` (1 s; la mirada dura 200 ms): la pantalla no cambió.
    expect(sent).toEqual(['Down'])
    // Y al vencer la mirada con el diálogo todavía abierto, la sesión no sigue.
    expect(refused[0]).toMatch(/sigue abierto después de 0 s \(1 ↓ mandadas\)/)
  })

  it('waits for the redraw after a Down before sending another one', async () => {
    const { sent, watch } = keys([ON_NO, ON_NO, ON_NO, ON_YES])
    expect(await acceptTrustDialog(watch)).toBe(true)
    expect(sent).toEqual(['Down', 'Enter'])
  })

  it('another Down when the screen changed with "No" still selected, never more than four', async () => {
    const screens = [ON_NO, `${ON_NO}\n`, `${ON_NO}\n\n`, `${ON_NO}\n\n\n`, `${ON_NO}\n\n\n\n`]
    const { sent, watch } = keys(screens)
    expect(await acceptTrustDialog(watch)).toBe(false)
    expect(sent).toEqual(['Down', 'Down', 'Down', 'Down'])
  })

  /** Un panel que hace lo que haría el CLI: la ↓ mueve la marca (y, si el menú da la vuelta,
   *  vuelve a "No"), salvo las primeras `lost`, que llegan antes de que lea el teclado. */
  const menu = (lost: number, wraps = true) => {
    let yes = false
    let ignored = 0
    const sent: string[] = []
    const refused: string[] = []
    const logs: string[] = []
    return {
      sent,
      refused,
      logs,
      watch: {
        capture: async () => (yes ? ON_YES : ON_NO),
        confirm: async () => {
          sent.push(yes ? 'Enter' : 'Enter-on-No')
        },
        down: async () => {
          sent.push('Down')
          if (ignored < lost) {
            ignored++
            return
          }
          yes = wraps ? !yes : true
        },
        refuse: async (reason: string) => {
          refused.push(reason)
        },
        log: (message: string) => {
          logs.push(message)
        },
        expectedPath: WORKTREE as string | string[],
        pollMs: 10,
        downRetryMs: 30,
        timeoutMs: 300,
        sleep: async () => {},
      },
    }
  }

  it('repeats a Down that was lost (no redraw) and accepts once "Yes" shows up', async () => {
    const { sent, refused, watch } = menu(1)
    expect(await acceptTrustDialog(watch)).toBe(true)
    expect(sent).toEqual(['Down', 'Down', 'Enter'])
    expect(refused).toEqual([])
  })

  it('waits downRetryMs before repeating: no burst of keys on the same screen', async () => {
    const { sent, watch } = menu(1)
    let captures = 0
    const capture = watch.capture
    await acceptTrustDialog({
      ...watch,
      capture: async () => {
        captures++
        return capture()
      },
    })
    // ↓ en la 1.ª captura; la 2.ª recién a los 30 ms (4.ª captura con polls de 10 ms); el Enter,
    // con "Yes" en dos capturas seguidas y 30 ms después de la última ↓ (7.ª captura).
    expect(sent).toEqual(['Down', 'Down', 'Enter'])
    expect(captures).toBe(7)
  })

  it('with every Down lost, it stops at four and never presses Enter on "No"', async () => {
    const { sent, refused, logs, watch } = menu(99)
    expect(await acceptTrustDialog(watch)).toBe(false)
    expect(sent).toEqual(['Down', 'Down', 'Down', 'Down'])
    expect(refused).toHaveLength(1)
    expect(refused[0]).toMatch(/sigue abierto después de 0 s \(4 ↓ mandadas\): no avanzó solo/)
    expect(logs.at(-1)).toBe('confianza: sigue abierto al vencer la mirada (4 ↓): cierro la sesión')
  })

  it('a menu that wraps around: never Enter on "No", only once "Yes" is on screen', async () => {
    // Pierde la 1.ª, la 2.ª baja a "Yes": el Enter sale sobre "Yes" aunque el menú dé la vuelta.
    const { sent, watch } = menu(1, true)
    expect(await acceptTrustDialog(watch)).toBe(true)
    expect(sent).not.toContain('Enter-on-No')
    expect(sent.at(-1)).toBe('Enter')
  })

  it('logs what it saw and what it sent, without the screen', async () => {
    const { logs, watch } = menu(1)
    await acceptTrustDialog(watch)
    expect(logs).toEqual([
      'confianza: el CLI muestra el diálogo con "No" marcado (a los 0 ms)',
      'confianza: ↓ con "No" marcado (1/4)',
      'confianza: ↓ con "No" marcado (2/4, la anterior no se redibujó)',
      'confianza: Enter con "Yes" marcado (2 ↓ antes)',
    ])
    expect(logs.join('\n')).not.toContain('Quick safety check')
  })

  it('a late Down still queued: no Enter on a "Yes" that shows up once and goes back to "No"', async () => {
    // ↓ a los 0 ms; repetida a los 30 (no se redibujó). La 1.ª llega tarde: "Yes" a los 40 y, al
    // procesarse la 2.ª, otra vez "No". Con el Enter sobre ese "Yes", el CLI habría elegido salir.
    const screens = [ON_NO, ON_NO, ON_NO, ON_NO, ON_YES, ON_NO, ON_NO, ON_NO, ON_NO, ON_YES]
    let at = 0
    const { sent, watch } = keys(screens)
    const capture = watch.capture
    const enterAt: number[] = []
    expect(
      await acceptTrustDialog({
        ...watch,
        capture: async () => {
          at++
          return capture()
        },
        confirm: async () => {
          enterAt.push(at)
          await watch.confirm()
        },
      }),
    ).toBe(true)
    expect(sent).toEqual(['Down', 'Down', 'Down', 'Enter'])
    // El Enter no salió en la 5.ª captura (el "Yes" de paso), sino con "Yes" estable.
    expect(enterAt[0]).toBeGreaterThan(10)
  })

  /** El CLI ya trabajando: su pie de prompt. */
  const READY = `⏺ Leyendo src/…\n────\n❯ \n────\n  ⏵⏵ bypass permissions on (shift+tab to cycle)`

  it('stops watching as soon as the CLI shows its prompt: later output is the agent’s', async () => {
    // Si el agente imprime algo idéntico al diálogo, ya no se le mandan teclas ni se mata la sesión.
    const { sent, refused, logs, watch } = menu(0)
    let captures = 0
    const screens = [READY, ON_NO, ON_NO]
    expect(
      await acceptTrustDialog({
        ...watch,
        capture: async () => screens[Math.min(captures++, screens.length - 1)] as string,
      }),
    ).toBe(false)
    expect(captures).toBe(1)
    expect(sent).toEqual([])
    expect(refused).toEqual([])
    expect(logs).toEqual(['confianza: el CLI ya espera input (a los 0 ms): dejo de mirar'])
  })

  it('after accepting, the CLI prompt also ends the watch (even with rejectProjectMcp)', async () => {
    const { sent, watch } = keys([ON_YES, READY, ON_NO], { rejectProjectMcp: true })
    expect(await acceptTrustDialog(watch)).toBe(true)
    expect(sent).toEqual(['Enter'])
  })

  it('the log does not carry folders: neither the worktree nor the one the dialog shows', async () => {
    const logs: string[] = []
    const { watch } = keys([ON_NO.replace('task-5172', 'task-9999')], {
      log: (message: string) => logs.push(message),
    })
    await acceptTrustDialog(watch)
    expect(logs.at(-1)).toBe('confianza: el diálogo es por otra carpeta: cierro la sesión')
    expect(logs.join('\n')).not.toMatch(/\/Users|task-\d+/)
  })

  it('a session that never shows the dialog is not refused when the watch ends', async () => {
    const { sent, refused, watch } = keys(['⏺ Leyendo src/…'])
    expect(await acceptTrustDialog(watch)).toBe(false)
    expect(sent).toEqual([])
    expect(refused).toEqual([])
  })

  it('a dialog that shows up late (after the shell and the CLI start) is still accepted', async () => {
    const { sent, watch } = keys([...Array(8).fill(''), ON_NO, ON_YES])
    expect(await acceptTrustDialog(watch)).toBe(true)
    expect(sent).toEqual(['Down', 'Enter'])
  })

  it('takes the folder from inside the dialog, not from shell noise above it', async () => {
    const noisy = `/Users/alice/.zshrc:12: command not found: nvm\n${ON_NO}`
    expect(dialogPath(noisy)).toBe(WORKTREE)
    const { sent, refused, watch } = keys([noisy, `/Users/alice/.zshrc:12: x\n${ON_YES}`])
    expect(await acceptTrustDialog(watch)).toBe(true)
    expect(sent).toEqual(['Down', 'Enter'])
    expect(refused).toEqual([])
  })

  it('a dialog without a folder after its title is refused, not accepted', async () => {
    const noFolder = ON_YES.replace(/ \/Users[^\n]*\n eb[^\n]*\n/, '')
    expect(dialogPath(noFolder)).toBeUndefined()
    const { sent, refused, watch } = keys([noFolder])
    expect(await acceptTrustDialog(watch)).toBe(false)
    expect(sent).toEqual([])
    expect(refused[0]).toMatch(/una carpeta que no muestra/)
  })

  it('without a way to go down, it leaves the dialog alone', async () => {
    const { sent, watch } = keys([ON_NO], { down: undefined })
    expect(await acceptTrustDialog(watch)).toBe(false)
    expect(sent).toEqual([])
  })

  it('a dialog for another folder is not touched: the run is refused with the reason', async () => {
    const { sent, refused, watch } = keys([ON_NO.replace('task-5172', 'task-9999'), ON_YES])
    expect(await acceptTrustDialog(watch)).toBe(false)
    expect(sent).toEqual([])
    expect(refused[0]).toMatch(/task-9999 y no por el worktree de la corrida/)
  })

  it('also with "Yes" already selected: another folder is refused', async () => {
    const { sent, refused, watch } = keys([ON_YES.replace('shop-w', 'evil-w')])
    expect(await acceptTrustDialog(watch)).toBe(false)
    expect(sent).toEqual([])
    expect(refused).toHaveLength(1)
  })

  it('accepts the real path when the worktree is behind a symlink', async () => {
    const { sent, watch } = keys([ON_YES], { expectedPath: ['/var/x/task-5172', WORKTREE] })
    expect(await acceptTrustDialog(watch)).toBe(true)
    expect(sent).toEqual(['Enter'])
  })

  it('a dialog with another wording is not recognised and not touched', async () => {
    const unknown = ON_NO.replace('Yes, I trust this folder', 'Allow access').replace(
      'No, exit',
      'Deny',
    )
    const { sent, refused, watch } = keys([unknown])
    expect(await acceptTrustDialog(watch)).toBe(false)
    expect(sent).toEqual([])
    expect(refused).toEqual([])
  })
})
