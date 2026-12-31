/**
 * Lo que no se puede romper aunque el runner o pulse-termd fallen (revisión del PR #385): una
 * respuesta corre una sola vez, la bandeja caída no retira preguntas, lo contestado con el daemon
 * caído se recupera, el merge desde fuera de la ventana confirma, un 401 para, un 5xx vuelve a
 * preguntar, una sincronización a la vez y el token del runner se lee una vez. Contra el runner
 * falso y el pulse-termd de mentira con `ask_lane`, en sockets de /tmp.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ConfigError, DEFAULTS, loadConfig, safeRunnerUrl, saveKey } from '../src/config.js'
import { ControlClient } from '../src/control.js'
import { Daemon } from '../src/daemon/daemon.js'
import { RETRY_MIN_MS } from '../src/daemon/pulse-sync.js'
import type { Exec } from '../src/runner/token.js'
import { KEYCHAIN } from '../src/runner/token.js'
import { FakeRunner, RUNNER_TOKEN } from './fake-runner.js'
import { FakeTermd } from './fake-termd.js'
import { prData } from './fixtures.js'

setDefaultTimeout(30_000)
delete process.env.PULSE_TERM_SOCK

const LANE = ['ask', 'ask_no_pane', 'ask_key', 'notice', 'ask_lane']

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
    await Bun.sleep(25)
  }
}

type Rig = {
  dir: string
  runner: FakeRunner
  termd: FakeTermd
  t: ControlClient
  d: Daemon
  ran: string[][]
  start: () => Promise<Daemon>
  /** Lo que se le pidió al asistente. */
  prompts: string[]
  /** Lo que cambia del PR que lee `gh`. */
  pr?: Record<string, unknown>
}

const rigs: Rig[] = []

/** Runner falso + pulse-termd de mentira + pulse-iaflowd con archivos en /tmp. */
async function rig(
  opts: { env?: NodeJS.ProcessEnv; dir?: string; runner?: FakeRunner; termd?: FakeTermd } = {},
): Promise<Rig> {
  const dir = opts.dir ?? mkdtempSync('/tmp/pi-r-')
  const runner = opts.runner ?? new FakeRunner().start()
  const termd = opts.termd ?? new FakeTermd(join(dir, 't.sock'), LANE)
  if (!opts.termd) await termd.start()
  const ran: string[][] = []
  const exec: Exec = async (argv) => {
    ran.push(argv)
    if (argv.join(' ') === 'gh auth token') return { code: 0, stdout: 'gho_prueba\n' }
    if (argv.join(' ') === KEYCHAIN.join(' ')) return { code: 0, stdout: `${RUNNER_TOKEN}\n` }
    if (argv[1] === 'api') return { code: 0, stdout: JSON.stringify({ data: prData(r.pr) }) }
    return { code: 1, stdout: '' }
  }
  const t = await ControlClient.connect(termd.socket, 3000, 'pulse-termd')
  const r = { dir, runner, termd, t, ran, prompts: [] as string[] } as Rig
  r.start = async () => {
    r.d = new Daemon({
      cfg: { ...DEFAULTS, runner_url: runner.url },
      socket: join(dir, 'c.sock'),
      files: {
        journal: join(dir, 'journal'),
        cache: join(dir, 'cache.json'),
        cursors: join(dir, 'cursors.json'),
        asks: join(dir, 'asks.json'),
        log: join(dir, 'd.log'),
      },
      termSocket: termd.socket,
      exec,
      assist: async (p) => {
        r.prompts.push(p)
        return { ok: true, text: JSON.stringify({ understood: 'Explicado.', options: [] }) }
      },
      env: opts.env ?? { IA_FLOW_API_TOKEN: RUNNER_TOKEN },
      tokenFile: join(dir, 'no-hay-token'),
      timing: { downGraceMs: 200, slowMs: 60_000, tickMs: 40, debounceMs: 30 },
    })
    await r.d.start()
    return r.d
  }
  rigs.push(r)
  return r
}

afterEach(async () => {
  for (const r of rigs.splice(0)) {
    await r.d?.stop().catch(() => {})
    r.t.close()
    r.termd.stop()
    r.runner.stop()
  }
})

const open = (r: Rig) =>
  r.termd.asks.filter(
    (a) => a.owner === 'iaflow' && a.state !== 'withdrawn' && a.state !== 'answered',
  )
const posts = (r: Rig, action: string) =>
  r.runner.seen.filter((s) => s.method === 'POST' && s.body?.action === action)
const answer = (r: Rig, id: string, option: number, by: string) =>
  r.t.request('answer', { ask: id, option, by })
const askOf = (r: Rig, kind: string) =>
  r.termd.asks.find((a) => a.meta?.kind === kind && a.state !== 'withdrawn')

describe('pulse-iaflowd cuando algo falla', () => {
  test('1 · con la bandeja caída no retira preguntas, no republica eventos y no repite una acción', async () => {
    const r = await rig()
    await r.start()
    await waitFor(() => (open(r).length === 3 ? true : undefined), 'las tres preguntas')
    const prd = askOf(r, 'prd')!
    await answer(r, prd.id, 0, 'window')
    await waitFor(() => (posts(r, 'approve_prd').length === 1 ? true : undefined), 'approve_prd')
    const published = r.d.journal.size

    r.runner.inboxFails = true
    await r.d.refresh('all')
    await Bun.sleep(100)
    expect(r.termd.received.filter((x) => x.op === 'unask')).toEqual([])
    expect(r.d.snap.cards.length).toBe(5) // la lectura fallida no toca lo que se sabía

    r.runner.inboxFails = false
    await r.d.refresh('all')
    await Bun.sleep(100)
    expect(posts(r, 'approve_prd').length).toBe(1) // la misma key no corre dos veces
    expect(r.d.journal.size).toBe(published) // ni needs_you/prd_ready de nuevo
  })

  test('2 · al arrancar recupera lo que se contestó con el daemon caído y olvida lo retirado', async () => {
    const r = await rig()
    await r.start()
    await waitFor(() => (open(r).length === 3 ? true : undefined), 'las tres preguntas')
    await r.d.stop()
    // con el daemon caído: Julián aprueba el PRD y alguien retira la duda
    await answer(r, askOf(r, 'prd')!.id, 0, 'phone')
    await r.t.request('unask', { ask: askOf(r, 'doubt')!.id })
    await r.start()
    await waitFor(
      () => (posts(r, 'approve_prd').length === 1 ? true : undefined),
      'approve_prd recuperado',
    )
    expect(
      r.d.sync?.info().some((i) => i.kind === 'doubt' && open(r).every((a) => a.id !== i.id)),
    ).toBe(false)
    await Bun.sleep(100)
    expect(posts(r, 'approve_prd').length).toBe(1)
  })

  test('2b · una aplazada hace más de 14 días no se vuelve a preguntar al arrancar (pulse-term/T1470)', async () => {
    const r = await rig()
    await r.start()
    await waitFor(() => (open(r).length === 3 ? true : undefined), 'las tres preguntas')
    const prd = askOf(r, 'prd')!
    const later = (prd.options as string[]).findIndex((o) => /después/i.test(o))
    await answer(r, prd.id, later, 'phone')
    await waitFor(() => open(r).some((a) => a.key.includes(':later-')) || undefined, 'la aplazada')
    await r.d.stop()
    // pasaron 20 días desde que se contestó la primera: pulse-termd ya no la guarda
    r.termd.asks.splice(r.termd.asks.indexOf(prd), 1)
    const file = join(r.dir, 'asks.json')
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    for (const k of Object.keys(saved.done)) saved.done[k] -= 20 * 86_400_000
    writeFileSync(file, JSON.stringify(saved))
    const before = r.termd.asks.length
    await r.start()
    await r.d.sync!.sync(r.d.snap)
    expect(r.termd.asks.length).toBe(before)
    expect(open(r).filter((a) => a.meta?.kind === 'prd').length).toBe(1)
  })

  test('3 · con ask_lane, un merge contestado por la CLI pasa por la confirmación', async () => {
    const r = await rig()
    await r.start()
    await waitFor(() => askOf(r, 'merge'), 'la pregunta de merge')
    await answer(r, askOf(r, 'merge')!.id, 0, 'cli')
    const confirm = await waitFor(() => askOf(r, 'merge_confirm'), 'la confirmación')
    expect(posts(r, 'merge')).toEqual([])
    await answer(r, confirm.id, 1, 'cli')
    await waitFor(() => (posts(r, 'merge').length === 1 ? true : undefined), 'el merge')
  })

  test('4 · una sola sincronización a la vez: llamadas juntas no duplican preguntas', async () => {
    const r = await rig()
    await r.start()
    await waitFor(() => (open(r).length === 3 ? true : undefined), 'las tres preguntas')
    const before = r.termd.received.filter((x) => x.op === 'ask').length
    r.termd.asks.splice(0) // pulse-termd perdió todo: la próxima vuelta las pide de nuevo
    // @ts-expect-error: se limpia lo que el plugin cree abierto para forzar una vuelta que pregunte
    r.d.sync.open.clear()
    await Promise.all([
      r.d.sync!.sync(r.d.snap),
      r.d.sync!.sync(r.d.snap),
      r.d.sync!.sync(r.d.snap),
    ])
    expect(r.termd.received.filter((x) => x.op === 'ask').length - before).toBe(3)
  })

  test('5a · un 401 del stream dice «token inválido», marca caído y no reintenta', async () => {
    const runner = new FakeRunner()
    runner.streamStatus = 401
    runner.start()
    const r = await rig({ runner })
    await r.start()
    await waitFor(
      () => (r.d.snap.runner.error?.startsWith('token inválido (401)') ? true : undefined),
      'token inválido',
    )
    expect(r.d.snap.runner.down_since).toBeDefined()
    await Bun.sleep(300)
    expect(r.runner.seen.filter((s) => s.path === '/api/stream').length).toBe(1)
  })

  test('5b · una acción que falla con 5xx vuelve a preguntar cuando el runner contesta, diciendo qué pasó', async () => {
    const r = await rig()
    await r.start()
    await waitFor(() => askOf(r, 'prd'), 'la pregunta del PRD')
    r.runner.actionStatus = 502
    await answer(r, askOf(r, 'prd')!.id, 0, 'window')
    await waitFor(() => (r.termd.notices[0] ? true : undefined), 'el aviso del fallo')
    expect(r.termd.notices[0]?.title).toStartWith('No se pudo aprobar el PRD de subscriptions#2452')
    const again = () =>
      r.termd.asks.find(
        (a) => a.meta?.kind === 'prd' && /:again-\d+$/.test(a.key) && a.state === 'open',
      )
    // al instante no vuelve (T656): ni con otra vuelta de la sync
    await r.d.sync!.sync(r.d.snap)
    expect(again()).toBeUndefined()
    // con una lectura buena del runner pasados RETRY_MIN_MS, sí, y dice qué pasó
    const later = Date.now() + RETRY_MIN_MS + 1_000
    await r.d.sync!.sync({ ...r.d.snap, at: later }, later)
    const back = await waitFor(again, 'la pregunta otra vez')
    expect(back.detail).toStartWith('La última vez el runner contestó 502')
    r.runner.actionStatus = 200
    await answer(r, back.id, 0, 'window')
    await waitFor(
      () => (posts(r, 'approve_prd').length === 2 ? true : undefined),
      'el segundo intento',
    )
  })

  test('5c · «Lo veo después» no corre nada y vuelve a preguntar en «pueden esperar»', async () => {
    const r = await rig()
    await r.start()
    await waitFor(() => askOf(r, 'prd'), 'la pregunta del PRD')
    const prd = askOf(r, 'prd')!
    await answer(r, prd.id, prd.options.indexOf('Lo veo después'), 'window')
    const later = await waitFor(
      () =>
        r.termd.asks.find(
          (a) => a.meta?.kind === 'prd' && /:later-\d+$/.test(a.key) && a.state === 'open',
        ),
      'la pregunta en «pueden esperar»',
    )
    expect(later.lane).toBe('later')
    expect(later.options).toEqual(prd.options)
    expect(r.runner.seen.some((s) => s.method === 'POST' && s.body?.action)).toBe(false)
    // otra vuelta del runner no la retira ni la duplica
    await r.d.refresh('all')
    await Bun.sleep(150)
    expect(r.termd.asks.filter((a) => a.meta?.kind === 'prd' && a.state === 'open').length).toBe(1)
    expect(r.termd.received.filter((x) => x.op === 'unask')).toEqual([])
    // y al contestarla de verdad corre la acción
    await answer(r, later.id, 0, 'window')
    await waitFor(() => (posts(r, 'approve_prd').length === 1 ? true : undefined), 'approve_prd')
  })

  test('7a · el token del Llavero se lee una vez, no en cada pedido', async () => {
    const r = await rig({ env: {} })
    await r.start()
    await waitFor(() => (open(r).length === 3 ? true : undefined), 'las tres preguntas')
    await r.d.refresh('all')
    expect(r.ran.filter((a) => a.join(' ') === KEYCHAIN.join(' ')).length).toBe(1)
    // el log dice de dónde salió, nunca el valor (pulse-term T686)
    const log = readFileSync(join(r.dir, 'd.log'), 'utf8')
    expect(log).toContain('credencial del runner desde el Llavero (servicio ia-flow)')
    expect(log).not.toContain(RUNNER_TOKEN)
  })
})

describe('la config', () => {
  test('7b · el runner va por https, o http sólo a esta Mac', () => {
    expect(safeRunnerUrl('https://ia-flow.ss.acme.dev')).toBe(true)
    expect(safeRunnerUrl('http://127.0.0.1:4100')).toBe(true)
    expect(safeRunnerUrl('http://localhost:4100')).toBe(true)
    expect(safeRunnerUrl('http://ia-flow.ss.acme.dev')).toBe(false)
    expect(() => loadConfig(null, { IA_FLOW_API_URL: 'http://runner.example.com' })).toThrow(
      ConfigError,
    )
    const dir = mkdtempSync('/tmp/pi-c-')
    expect(() =>
      saveKey(join(dir, 'config.json'), 'runner_url', 'http://runner.example.com'),
    ).toThrow(ConfigError)
  })
})

describe('un rechazo del runner, por el cliente de verdad', () => {
  const merge = async (r: Rig, set: () => void) => {
    await r.start()
    const q = await waitFor(
      () => r.termd.asks.find((a) => a.state === 'open' && a.meta.kind === 'merge'),
      'la pregunta del merge',
    )
    set()
    await r.t.request('answer', { ask: q.id, option: 0, by: 'window' })
    await waitFor(
      () => r.termd.notices.find((n) => n.title.startsWith('No se pudo mergear')),
      'el aviso',
    )
    return () =>
      r.termd.asks.find((a) => a.state === 'open' && a.meta.kind === 'merge' && a.id !== q.id)
  }

  for (const [status, message] of [
    [403, 'julianjab no puede mergear en acme/lh-seller'],
    [409, 'el PR tiene conflictos'],
  ] as const)
    test(`${status}: no se hizo, y el asistente lo explica`, async () => {
      const r = await rig()
      const back = await waitFor(
        await merge(r, () => {
          r.runner.reject = { status, message }
        }),
        'la pregunta de vuelta',
      )
      expect(back.detail).toStartWith(`No se pudo mergear lh-seller#4861: ${message}\n\nExplicado.`)
      expect(r.prompts.length).toBe(1)
      expect(r.prompts[0]).toContain(message)
    })

  test('502, firmado o no: vuelve cuando conteste, sin asistente y sin asegurar nada', async () => {
    for (const how of ['firmado', 'sin firmar', 'un 200 que no se entiende']) {
      const r = await rig()
      await merge(r, () => {
        if (how === 'firmado') r.runner.reject = { status: 502, message: 'GitHub no contestó' }
        else if (how === 'sin firmar') r.runner.actionStatus = 502
        else r.runner.garbled = true
      })
      expect(r.prompts).toEqual([])
      const saved = await waitFor(async () => {
        const all = JSON.parse(await Bun.file(join(r.dir, 'asks.json')).text())
        return Object.values<any>(all.retry)[0]
      }, 'lo guardado')
      expect(saved.spec.detail).toStartWith(
        `La última vez el runner contestó ${how.includes('200') ? 200 : 502}`,
      )
      expect(saved.spec.detail).toContain('no sé si alcanzó a hacerse')
    }
  })
})
