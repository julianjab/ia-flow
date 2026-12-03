/**
 * pulse-iaflowd de punta a punta: contra el runner falso (`fake-runner.ts`, HTTP + SSE) y contra un
 * pulse-termd propio en un socket temporal — el de PulseTerm.app si está instalado (o el de
 * `PULSE_TERMD`), y siempre contra el de mentira (`fake-termd.ts`). Nunca contra el runner ni el
 * pulse-termd de Julián.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { DEFAULTS } from '../src/config.js'
import { ControlClient } from '../src/control.js'
import { Daemon } from '../src/daemon/daemon.js'
import { termSocket } from '../src/pulse/link.js'
import type { Exec } from '../src/runner/token.js'
import { FakeRunner, RUNNER_TOKEN } from './fake-runner.js'
import { FakeTermd } from './fake-termd.js'

setDefaultTimeout(30_000)

// Regla: los tests nunca tocan el pulse-termd de Julián (su socket, sus paneles ni sus asks).
// Dentro de un panel, PULSE_TERM_SOCK apunta a ese pulse-termd: se borra para que nada lo tome por
// omisión, y cada socket que usa el test pasa por `own`, que falla con el de siempre.
const USER_SOCKET = termSocket({})
delete process.env.PULSE_TERM_SOCK
const own = (sock: string): string => {
  if (sock === USER_SOCKET || !sock.startsWith('/tmp/'))
    throw new Error(`socket de prueba fuera de /tmp: ${sock}`)
  return sock
}

const GH_TOKEN = 'gho_tokendepruebadejulian0000000000'

const realTermd = [
  process.env.PULSE_TERMD,
  join(homedir(), 'Applications/PulseTerm.app/Contents/MacOS/pulse-termd'),
].find((p): p is string => !!p && existsSync(p))

async function waitFor<T>(
  fn: () => Promise<T | undefined> | T | undefined,
  what: string,
  ms = 8000,
): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) throw new Error(`no llegó: ${what}`)
    await Bun.sleep(30)
  }
}

type Backend = { name: string; start: (dir: string) => Promise<{ sock: string; stop: () => void }> }

const backends: Backend[] = [
  {
    name: 'pulse-termd de mentira',
    start: async (dir) => {
      const sock = join(dir, 't.sock')
      const f = new FakeTermd(sock)
      await f.start()
      return { sock, stop: () => f.stop() }
    },
  },
  {
    name: 'pulse-termd de mentira con ask_lane',
    start: async (dir) => {
      const sock = join(dir, 't.sock')
      const f = new FakeTermd(sock, ['ask', 'ask_no_pane', 'ask_key', 'notice', 'ask_lane'])
      await f.start()
      return { sock, stop: () => f.stop() }
    },
  },
]
if (realTermd)
  backends.push({
    name: 'pulse-termd de verdad',
    start: async (dir) => {
      const sock = join(dir, 't.sock')
      const child: ChildProcess = spawn(realTermd, ['--socket', sock], {
        env: {
          ...process.env,
          HOME: dir,
          SHELL: '/bin/sh',
          ENV: '/dev/null',
          PULSE_TERM_SOCK: sock,
        },
        stdio: 'ignore',
      })
      await waitFor(() => existsSync(sock), 'el socket de pulse-termd')
      return { sock, stop: () => child.kill() }
    },
  })

for (const backend of backends) {
  describe(`pulse-iaflowd con ${backend.name}`, () => {
    // los sockets en /tmp: la ruta del tmp de macOS pasa del largo de un socket Unix
    const dir = mkdtempSync('/tmp/pi-')
    const runner = new FakeRunner()
    const ran: string[][] = []
    const exec: Exec = async (argv) => {
      ran.push(argv)
      if (argv.join(' ') === 'gh auth token') return { code: 0, stdout: `${GH_TOKEN}\n` }
      if (argv[0] === 'gh' && argv[1] === 'pr')
        return {
          code: 0,
          stdout: JSON.stringify({
            statusCheckRollup: Array.from({ length: 14 }, () => ({ conclusion: 'SUCCESS' })),
            reviews: [{ state: 'APPROVED', author: { login: 'ana' } }],
            additions: 212,
            deletions: 40,
            changedFiles: 6,
          }),
        }
      return { code: 1, stdout: '' }
    }
    let term: { sock: string; stop: () => void }
    let t: ControlClient
    let d: Daemon
    let pane = ''

    beforeAll(async () => {
      runner.start()
      term = await backend.start(dir)
      t = await ControlClient.connect(own(term.sock), 3000, 'pulse-termd')
      pane = (await t.request('create', { cwd: dir, mode: 'tab' })).pane.id
      await t.request('annotate', { pane, owner: 'iaflow', meta: { role: 'custodia' } })
      d = new Daemon({
        cfg: { ...DEFAULTS, runner_url: runner.url },
        socket: join(dir, 'c.sock'),
        files: null,
        termSocket: own(term.sock),
        exec,
        env: { IA_FLOW_API_TOKEN: RUNNER_TOKEN },
        tokenFile: join(dir, 'no-hay-token'),
        timing: { downGraceMs: 300, slowMs: 60_000, tickMs: 50, debounceMs: 50 },
      })
      await d.start()
    })

    afterAll(async () => {
      await d?.stop()
      t?.close()
      term?.stop()
      runner.stop()
      rmSync(dir, { recursive: true, force: true })
    })

    const asks = async () =>
      ((await t.request('asks')).asks as any[]).filter((a) => a.owner === 'iaflow')
    const custodia = async () =>
      ((await t.request('list')).panes as any[]).find((p) => p.id === pane)?.owners?.iaflow?.meta ??
      {}

    test('lee el runner con su token y pone una pregunta por decisión', async () => {
      const open = await waitFor(async () => {
        const a = (await asks()).filter((x) => x.state !== 'withdrawn')
        return a.length === 3 ? a : undefined
      }, 'las tres preguntas')
      expect(open.map((a) => a.meta.kind).sort()).toEqual(['doubt', 'merge', 'prd'])
      const merge = open.find((a) => a.meta.kind === 'merge')
      expect(merge.detail).toContain(
        'Checks: 14 de 14 ✓ · Aprobaciones: 1 · +212 −40 en 6 archivos',
      )
      expect(runner.seen.every((s) => s.headers['x-ia-flow-token'] === RUNNER_TOKEN)).toBe(true)
      expect(runner.streaming).toBe(1)
    })

    test('la custodia lleva ✋ N, ▶ N, el ícono y la fase', async () => {
      const meta = await waitFor(async () => {
        const m = await custodia()
        return m.indicators?.needs ? m : undefined
      }, 'los indicadores')
      expect(meta.indicators.needs.text).toBe('✋ 3')
      expect(meta.indicators.running.text).toBe('▶ 1')
      expect(meta.icon).toEqual({ glyph: '▤', name: 'runner' })
      expect(meta.summary.text).toBe('1 card en Review')
    })

    test('aprobar el PRD corre la acción con el gh de Julián y avisa qué pasó', async () => {
      const prd = (await asks()).find((a) => a.meta.kind === 'prd' && a.state !== 'withdrawn')
      await t.request('answer', { ask: prd.id, option: 0, by: 'test' })
      const post = await waitFor(
        () => runner.seen.find((s) => s.method === 'POST' && s.body?.action === 'approve_prd'),
        'el POST de approve_prd',
      )
      expect(post.path).toBe('/api/tasks/la-haus/subscriptions/2452/actions')
      expect(post.headers['x-github-token']).toBe(GH_TOKEN)
      const notices = await waitFor(async () => {
        const n = ((await t.request('notices')).notices as any[]).filter(
          (x) => x.owner === 'iaflow',
        )
        return n.length ? n : undefined
      }, 'el aviso')
      expect(notices[0].title).toBe('Aprobado · subscriptions#2452 pasa a Build')
    })

    test('el merge nunca corre sin confirmación', async () => {
      const features: string[] = (await t.request('status')).features ?? []
      const lane = features.includes('ask_lane')
      const merge = (await asks()).find((a) => a.meta.kind === 'merge' && a.state !== 'withdrawn')
      if (lane) {
        // la confirmación va en la pregunta: quien la muestra confirma antes de contestar
        expect(merge.confirms).toEqual([
          { option: 0, text: '¿Mergear lh-seller#4861 a main? Squash, y se borra la rama.' },
        ])
        // con `answer_where` (pulse-term T568) el daemon pone `window` sólo si contesta la conexión de la
        // ventana, la que se declara `pulse-term-gui`: un `by` no alcanza
        const w = features.includes('answer_where')
          ? await ControlClient.connect(own(term.sock), 3000, 'pulse-termd')
          : t
        if (w !== t) await w.request('subscribe', { events: [], owner: 'pulse-term-gui' })
        await w.request('answer', { ask: merge.id, option: 0, by: 'window' })
        if (w !== t) w.close()
      } else {
        await t.request('answer', { ask: merge.id, option: 0, by: 'test' })
        const confirm = await waitFor(
          async () => (await asks()).find((a) => a.meta.kind === 'merge_confirm'),
          'la confirmación del merge',
        )
        expect(confirm.title).toBe('¿Mergear lh-seller#4861 a main? Squash, y se borra la rama.')
        expect(runner.seen.some((s) => s.body?.action === 'merge')).toBe(false)
        await t.request('answer', { ask: confirm.id, option: 1, by: 'test' })
      }
      await waitFor(() => runner.seen.find((s) => s.body?.action === 'merge'), 'el POST de merge')
    })

    test('publica por control.sock con cursor: lo que cambió llega y se puede releer', async () => {
      const c = await ControlClient.connect(join(dir, 'c.sock'))
      const got: any[] = []
      c.onEvent((e) => got.push(e))
      const sub = await c.request('subscribe', {
        name: 'test',
        filter: { types: ['ia-flow.card.*'] },
      })
      // la card del merge sale del tablero: el stream avisa y el daemon publica que terminó
      runner.state.tasks.tasks = runner.state.tasks.tasks.filter(
        (x) => x.ref !== 'la-haus/lh-seller#4861',
      )
      runner.state.inbox.items = runner.state.inbox.items.filter(
        (x) => x.ref !== 'la-haus/lh-seller#4861',
      )
      runner.push({ type: 'inbox', refs: ['la-haus/lh-seller#4861'] })
      const done = await waitFor(
        () => got.find((e) => e.type === 'ia-flow.card.done'),
        'ia-flow.card.done',
      )
      expect(done).toMatchObject({
        source: 'ia-flow',
        ref: 'la-haus/lh-seller#4861',
        subscription: sub.subscription,
      })
      await c.request('ack', { subscription: sub.subscription, seq: done.seq })
      c.close()
      // vuelve con su cursor: no se le repite lo ya confirmado
      const c2 = await ControlClient.connect(join(dir, 'c.sock'))
      const r = await c2.request('subscribe', { name: 'test', since: 'cursor' })
      expect(r.from).toBe(done.seq)
      c2.close()
      // y la vista ya no la tiene, pero sí en «Hoy»
      const c3 = await ControlClient.connect(join(dir, 'c.sock'))
      const hoy = await c3.request('view', { segment: 'hoy' })
      expect(hoy.sections[0].rows.map((x: any) => x.id)).toContain('la-haus/lh-seller#4861')
      // y la cuenta de la semana para «Cuándo pasa» de Ajustes › Flujo (T608)
      const seen = await c3.request('seen', { hours: 168 })
      expect(seen.hours).toBeGreaterThanOrEqual(1)
      expect(seen.events).toContainEqual({ type: 'ia-flow.card.done', count: 1 })
      c3.close()
    })

    test('session: filtra por los refs que anotó la sesión y current es la del foco (T708)', async () => {
      await t.request('annotate', {
        pane,
        owner: 'claude-code',
        meta: {
          github: {
            refs: [{ repo: 'julianjab/ia-flow', number: 88, kind: 'issue', role: 'touched' }],
          },
        },
      })
      const c = await ControlClient.connect(join(dir, 'c.sock'))
      const rows = (v: any) => v.sections.flatMap((x: any) => x.rows.map((r: any) => r.id))
      const mine = await waitFor(async () => {
        const v = await c.request('view', { query: 'session:current', focus: pane })
        return rows(v).length ? rows(v) : undefined
      }, 'las cards de la sesión')
      expect(mine).toEqual(['julianjab/ia-flow#88'])
      // sin foco, current no es ninguna
      expect(rows(await c.request('view', { query: 'session:current' }))).toEqual([])
      const opts = await c.request('complete', { query: 'session:', cursor: 8, focus: pane })
      expect(opts.options.map((o: any) => o.label)).toContain('current')
      c.close()
    })

    test('runner caído: publica runner.down y la custodia dice «runner caído»; al volver, runner.up', async () => {
      const c = await ControlClient.connect(join(dir, 'c.sock'))
      const got: any[] = []
      c.onEvent((e) => got.push(e))
      await c.request('subscribe', { filter: { types: ['ia-flow.runner.*'] } })
      runner.stop()
      await waitFor(() => got.find((e) => e.type === 'ia-flow.runner.down'), 'ia-flow.runner.down')
      await waitFor(
        async () =>
          (await custodia()).indicators?.runner?.text === 'runner caído' ? true : undefined,
        'runner caído',
      )
      runner.start()
      await waitFor(
        () => got.find((e) => e.type === 'ia-flow.runner.up'),
        'ia-flow.runner.up',
        15_000,
      )
      c.close()
    })

    test('ningún token sale por pulse-termd ni al log', async () => {
      const everything = JSON.stringify([
        await t.request('list'),
        await t.request('asks'),
        await t.request('notices'),
      ])
      expect(everything).not.toContain(RUNNER_TOKEN)
      expect(everything).not.toContain(GH_TOKEN)
      expect(d.log.lines.join('\n')).not.toContain(RUNNER_TOKEN)
      expect(d.log.lines.join('\n')).not.toContain(GH_TOKEN)
    })
  })
}
