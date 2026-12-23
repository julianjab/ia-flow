#!/usr/bin/env -S bun --no-env-file
/**
 * `pulse-iaflow`: la CLI del plugin. Lo que corre pulse-term por la op `run` (el manifiesto) y lo que
 * usa Julián a mano.
 *
 *   daemon [--detach]              pulse-iaflowd en primer plano (o suelto, si no corre)
 *   view [activas|fallo|hoy]       la vista Runner (el JSON del kit); sin daemon, la del cache
 *   action <ref> <acción> [--comment <texto>]   una acción del runner firmada con `gh auth token`
 *   refresh | status [--json] | quit
 *   custodia choices <pane> | custodia on|off <pane>   marcar el panel como custodia del runner
 *   claim <dueño/repo#n> <carpeta> «⤓ Aquí» en un checkout sin confianza: la marca y arranca Claude
 *   config get --json | config set <clave> <valor>
 *   self status --json             para Ajustes › Plugins
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'

import { configProblems, homeDir, loadConfig, paths, saveKey } from './config.js'
import { ControlClient } from './control.js'
import { pulseAgent } from './daemon/assistant.js'
import { ClaimDirs, claudeConfigFile, trust } from './daemon/claim-dirs.js'
import { Daemon } from './daemon/daemon.js'
import { lockHolder, lockPath, pidAlive } from './daemon/lock.js'
import type { Snapshot } from './model/snapshot.js'
import { OWNER } from './pulse/asks.js'
import { termSocket } from './pulse/link.js'
import { RunnerClient } from './runner/client.js'
import { exec, githubToken, runnerToken, runnerTokenFrom, SOURCE_TEXT } from './runner/token.js'
import { complete } from './view/complete.js'
import { claimPrompt } from './view/rows.js'
import { runnerView, segmentQuery } from './view/runner.js'

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  .version as string

const home = homeDir()
const p = paths(home)
/** Estricta para lo que habla con el runner; la vista del cache, `config get` y `self status`, no. */
const cfg = (strict = true) => loadConfig(p.config, process.env, { strict })

const out = (v: unknown): void => {
  process.stdout.write(`${JSON.stringify(v)}\n`)
}
const fail = (msg: string, code = 1): never => {
  process.stderr.write(`${msg}\n`)
  process.exit(code)
}

async function control(timeoutMs = 1000): Promise<ControlClient | null> {
  if (!existsSync(p.socket)) return null
  try {
    return await ControlClient.connect(p.socket, timeoutMs)
  } catch {
    return null
  }
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

async function cmdDaemon(args: string[]): Promise<void> {
  // el lock dice si corre aunque su socket ya no conteste (uno que está saliendo)
  const holder = lockHolder(lockPath(p.socket))
  if (holder !== null || (await control())) {
    if (args.includes('--detach')) return out({ ok: true, running: true, pid: holder ?? undefined })
    fail(`pulse-iaflowd ya corre${holder ? ` (pid ${holder})` : ''}`)
  }
  if (args.includes('--detach')) {
    // sin el .env del cwd y fuera del repo: bun cargaba ia-flow/.env, con un IA_FLOW_API_TOKEN viejo
    // que le ganaba al del Llavero (401, pulse-term T686)
    const child = Bun.spawn([process.execPath, '--no-env-file', import.meta.path, 'daemon'], {
      stdio: ['ignore', 'ignore', 'ignore'],
      env: process.env,
      cwd: homedir(),
    })
    child.unref()
    return out({ ok: true, pid: child.pid })
  }
  const d = new Daemon({
    cfg: cfg(),
    socket: p.socket,
    files: {
      journal: p.journal,
      cache: p.cache,
      cursors: p.cursors,
      asks: p.asks,
      log: p.log,
      counts: p.counts,
      dirs: p.dirs,
    },
    termSocket: process.env.PULSE_IAFLOW_NO_TERM ? null : termSocket(),
    assist: pulseAgent(),
  })
  const bye = () => {
    setTimeout(() => process.exit(0), 3000).unref()
    void d.stop().then(() => process.exit(0))
  }
  process.on('SIGTERM', bye)
  process.on('SIGINT', bye)
  await d.start()
}

/** La vista con `query` escrito en el campo (`view` viene sin él, o con el `{segment}` de un manifiesto viejo). */
async function cmdView(query: string): Promise<void> {
  const width = Number(process.env.PULSE_TERM_VIEW_WIDTH) || undefined
  const c = await control()
  if (c) {
    try {
      // T708: la sesión con foco, para `session:current`
      const focus = process.env.PULSE_TERM_FOCUS ?? ''
      return out(await c.request('view', { query, width, focus }, 4000))
    } finally {
      c.close()
    }
  }
  let snap: Snapshot | null = null
  try {
    snap = JSON.parse(readFileSync(p.cache, 'utf8'))
  } catch {}
  if (!snap)
    return out({
      v: 1,
      summary: { title: 'Runner', meta: 'ia-flow · sin datos', settings: true },
      gate: {
        kind: 'start',
        title: 'pulse-iaflowd no corre',
        help: 'Arráncalo para ver el runner de ia-flow. Lee el token de IA_FLOW_API_TOKEN, de ~/.config/ia-flow/token o del Llavero (servicio ia-flow).',
        actions: [
          { id: 'start', label: 'Arrancar', primary: true, argv: ['<bin>', 'daemon', '--detach'] },
        ],
      },
      sections: [],
    })
  out(
    runnerView({
      snap,
      query,
      cfg: cfg(false),
      now: Date.now(),
      width,
      stale: { since: snap.at },
      dirs: new ClaimDirs(p.dirs).resolve(snap.cards.map((c) => c.repo)),
    }),
  )
}

/** El autocompletado del campo: lo arma el daemon con lo que tiene; sin él, del cache; sin nada, `null`. */
async function cmdComplete(args: string[]): Promise<void> {
  const query = args[0] ?? ''
  const cursor = Number(args[1]) || 0
  const c = await control()
  if (c) {
    try {
      const focus = process.env.PULSE_TERM_FOCUS ?? ''
      return out(await c.request('complete', { query, cursor, focus }, 4000))
    } finally {
      c.close()
    }
  }
  try {
    const snap: Snapshot = JSON.parse(readFileSync(p.cache, 'utf8'))
    return out(complete(query, cursor, snap, cfg(false), Date.now()))
  } catch {
    return out(null)
  }
}

async function cmdAction(args: string[]): Promise<void> {
  const [ref, action] = args
  if (!ref || !action)
    fail('uso: pulse-iaflow action <owner/repo#n> <acción> [--comment <texto>]', 2)
  const comment = flag(args, '--comment')
  const client = new RunnerClient({ url: cfg().runner_url, token: () => runnerToken() })
  const gh = await githubToken().catch((e) => fail((e as Error).message))
  const res = await client
    .action(ref as string, action as string, gh, comment ? { comment } : {})
    .catch((e) => fail((e as Error).message))
  // que la vista y las preguntas se pongan al día ya, sin esperar al stream
  const c = await control()
  if (c) {
    await c.request('refresh', {}, 30_000).catch(() => {})
    c.close()
  }
  if (!res.ok) fail(res.message)
  out(res)
}

const QUIT_WAIT_MS = 10_000

/** `quit` vuelve cuando el daemon ya no está (su pid y el lock), no cuando contestó. */
async function cmdQuit(): Promise<void> {
  const c = await control()
  let pid = lockHolder(lockPath(p.socket))
  if (c) {
    try {
      const r = await c.request('quit', {}, 5000)
      pid = typeof r?.pid === 'number' ? r.pid : pid
    } finally {
      c.close()
    }
  } else if (pid !== null) {
    // sin socket pero con el lock: uno que quedó trabado; se le pide por señal
    process.kill(pid, 'SIGTERM')
  }
  if (pid === null) return c ? out({ ok: true, stopped: true }) : fail('pulse-iaflowd no corre')
  const end = Date.now() + QUIT_WAIT_MS
  while (pidAlive(pid)) {
    if (Date.now() > end) fail(`pulse-iaflowd (pid ${pid}) no terminó en ${QUIT_WAIT_MS / 1000} s`)
    await Bun.sleep(50)
  }
  out({ ok: true, stopped: true, pid })
}

async function cmdSimple(op: string, args: string[]): Promise<void> {
  const c = await control()
  if (!c) {
    if (op === 'status')
      return args.includes('--json') ? out({ running: false }) : fail('pulse-iaflowd no corre')
    return fail('pulse-iaflowd no corre')
  }
  try {
    out(await c.request(op, {}, op === 'refresh' ? 60_000 : 5000))
  } finally {
    c.close()
  }
}

/** Marca (o desmarca) un panel como la custodia del runner: `meta.role` con el owner del plugin. */
async function cmdCustodia(args: string[]): Promise<void> {
  const [sub, pane] = args
  if (!pane) fail('uso: pulse-iaflow custodia choices|on|off <pane>', 2)
  const term = await ControlClient.connect(termSocket(), 2000, 'pulse-termd').catch(() =>
    fail('pulse-termd no contesta'),
  )
  try {
    if (sub === 'choices') {
      const list = await term.request('list')
      const me = (list.panes ?? []).find((x: any) => x.id === pane)
      const on = me?.owners?.[OWNER]?.meta?.role === 'custodia'
      return out({
        choices: [
          { value: 'on', label: 'Es la custodia del runner', selected: on },
          { value: 'off', label: 'No es la custodia', selected: !on },
        ],
        selected: on ? 'on' : 'off',
      })
    }
    if (sub !== 'on' && sub !== 'off') fail('uso: pulse-iaflow custodia choices|on|off <pane>', 2)
    await term.request('annotate', {
      pane,
      owner: OWNER,
      meta: { role: sub === 'on' ? 'custodia' : null },
    })
    out({ ok: true })
  } finally {
    term.close()
  }
  const c = await control()
  if (c) {
    await c.request('refresh', {}, 30_000).catch(() => {})
    c.close()
  }
}

async function cmdConfig(args: string[]): Promise<void> {
  if (args[0] === 'get') return out(cfg(false))
  if (args[0] === 'set') {
    const [, key, raw] = args
    if (!key || raw === undefined) fail('uso: pulse-iaflow config set <clave> <valor>', 2)
    let value: unknown = raw
    try {
      value = JSON.parse(raw as string)
    } catch {}
    try {
      saveKey(p.config, key as string, value)
    } catch (e) {
      fail((e as Error).message)
    }
    return out({ ok: true })
  }
  fail('uso: pulse-iaflow config get --json | config set <clave> <valor>', 2)
}

/**
 * `claim <dueño/repo#n> <carpeta>` (pulse-term T685): lo que corre «⤓ Aquí» en el panel nuevo cuando
 * Claude Code todavía no confía en el checkout de la card. La marca como de confianza (si no, Claude
 * arranca en «trust this folder?» y la card no le llega) y corre Claude con la card en esa carpeta.
 * Ctrl-C es de Claude: éste lo ignora y sale cuando Claude sale, con su código.
 */
async function cmdClaim(args: string[]): Promise<void> {
  const [ref = '', dir = ''] = args
  if (!/^[\w.-]+\/[\w.-]+#\d+$/.test(ref) || !isAbsolute(dir) || !existsSync(dir))
    fail('uso: claim <dueño/repo#n> <carpeta absoluta que exista>', 2)
  try {
    trust(claudeConfigFile(), dir)
  } catch (e) {
    process.stderr.write(`no pude marcar ${dir} como de confianza: ${(e as Error).message}\n`)
  }
  const child = Bun.spawn(['claude', claimPrompt(ref)], {
    cwd: dir,
    stdio: ['inherit', 'inherit', 'inherit'],
    env: process.env,
  })
  process.on('SIGINT', () => {})
  for (const sig of ['SIGTERM', 'SIGHUP'] as const) process.on(sig, () => child.kill(sig))
  process.exit(await child.exited)
}

async function cmdSelf(): Promise<void> {
  const problems: string[] = [...configProblems(cfg(false))]
  const token = await runnerTokenFrom().catch((e) => {
    problems.push((e as Error).message)
    return null
  })
  const gh = await exec(['gh', '--version'])
  if (gh.code !== 0) problems.push('falta gh: las acciones van firmadas con `gh auth token`')
  const c = await control()
  c?.close()
  out({
    installed: true,
    version: VERSION,
    enabled: !!c,
    problems,
    token_source: token ? SOURCE_TEXT[token.source] : null,
  })
}

async function main(): Promise<void> {
  const [cmd = 'status', ...args] = process.argv.slice(2)
  switch (cmd) {
    case 'daemon':
      return cmdDaemon(args)
    case 'view':
      return cmdView(segmentQuery(args[0]))
    case 'search':
      return cmdView(args[0] ?? '')
    case 'complete':
      return cmdComplete(args)
    case 'action':
      return cmdAction(args)
    case 'refresh':
    case 'status':
      return cmdSimple(cmd, args)
    case 'quit':
      return cmdQuit()
    case 'custodia':
      return cmdCustodia(args)
    case 'claim':
      return cmdClaim(args)
    case 'config':
      return cmdConfig(args)
    case 'self':
      return cmdSelf()
    case '--version':
      return out({ version: VERSION })
    default:
      fail(
        `no conozco «${cmd}»: daemon, view, search, complete, action, refresh, status, quit, custodia, claim, config, self`,
        2,
      )
  }
}

try {
  await main()
} catch (e) {
  fail((e as Error).message)
}
