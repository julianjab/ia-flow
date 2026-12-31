/**
 * El LaunchAgent de pulse-iaflowd (`self enable|disable|status`, pulse-term/T1469) con una carpeta de LaunchAgents y
 * un launchctl falsos: nunca los de Julián, ni su carpeta de pulse-iaflow. Los daemons corren de verdad en /tmp contra
 * el runner falso y sin pulse-termd.
 */
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { type ChildProcess, spawn } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { LABEL, plist, stableBun } from '../src/daemon/launchd.js'
import { lockHolder, lockPath, pidAlive } from '../src/daemon/lock.js'
import { FakeRunner, RUNNER_TOKEN } from './fake-runner.js'

setDefaultTimeout(30_000)

const MAIN = join(import.meta.dir, '../src/main.ts')
const UID = process.getuid?.()
let dir = ''
let runner: FakeRunner
let kids: ChildProcess[] = []

const home = () => join(dir, 'iaflow')
const file = () => join(dir, 'agents', `${LABEL}.plist`)
const holder = () => lockHolder(lockPath(join(home(), 'control.sock')))
const calls = () =>
  existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') : []

/** Lo que launchd le da a un LaunchAgent, y dónde están los falsos. */
const env = (): NodeJS.ProcessEnv => ({
  HOME: dir,
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  PULSE_IAFLOW_HOME: home(),
  PULSE_IAFLOW_NO_TERM: '1',
  PULSE_IAFLOW_LAUNCH_AGENTS: join(dir, 'agents'),
  PULSE_IAFLOW_LAUNCHCTL: join(dir, 'launchctl'),
  IA_FLOW_API_URL: runner.url,
})

function program(path: string, body: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
}

async function cli(...args: string[]) {
  const p = Bun.spawn([process.execPath, '--no-env-file', MAIN, ...args], {
    env: env(),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
  ])
  return { status: await p.exited, stdout, stderr }
}
const selfStatus = async () => JSON.parse((await cli('self', 'status', '--json')).stdout)

async function daemon(argv: string[]): Promise<ChildProcess> {
  const d = spawn(argv[0] as string, argv.slice(1), { env: env(), cwd: '/', stdio: 'ignore' })
  kids.push(d)
  const end = Date.now() + 8000
  while (holder() !== d.pid || !existsSync(join(home(), 'control.sock'))) {
    if (Date.now() > end) throw new Error('el daemon no arrancó')
    await Bun.sleep(30)
  }
  return d
}

beforeEach(() => {
  dir = mkdtempSync('/tmp/pi-ld-')
  runner = new FakeRunner().start()
  program(join(dir, 'launchctl'), `echo "$*" >>"${dir}/calls"`)
  mkdirSync(join(dir, '.config/ia-flow'), { recursive: true })
  writeFileSync(join(dir, '.config/ia-flow/token'), RUNNER_TOKEN, { mode: 0o600 })
})
afterEach(() => {
  for (const k of kids) if (k.pid && pidAlive(k.pid)) k.kill('SIGKILL')
  kids = []
  runner.stop()
  rmSync(dir, { recursive: true, force: true })
})

test('el plist: rutas absolutas, KeepAlive, el log y lo que hay que escapar', () => {
  const p = plist({ bun: '/opt/bun', main: '/a & b/main.ts', log: '/h/l.log', env: { X: '<1>' } })
  expect(p).toContain(
    '<string>/opt/bun</string>\n    <string>--no-env-file</string>\n    <string>/a &amp; b/main.ts</string>\n    <string>daemon</string>',
  )
  expect(p).toContain('<key>RunAtLoad</key><true/>')
  expect(p).toContain('<key>KeepAlive</key><true/>')
  expect(p).toContain('<key>X</key><string>&lt;1&gt;</string>')
  expect(plist({ bun: 'b', main: 'm', log: 'l' })).not.toContain('EnvironmentVariables')
})

test('el bun de Homebrew queda por su link: actualizarlo no rompe el LaunchAgent', () => {
  const brew = join(realpathSync(dir), 'brew')
  const at = (v: string) => `${brew}/Cellar/bun/${v}/bin/bun`
  program(at('1.4.4'), 'exit 0')
  expect(stableBun(at('1.4.4'))).toBe(at('1.4.4')) // sin link
  mkdirSync(`${brew}/opt`)
  symlinkSync('../Cellar/bun/1.4.4', `${brew}/opt/bun`)
  const kept = stableBun(at('1.4.4'))
  expect(kept).toBe(`${brew}/opt/bun/bin/bun`)

  // `brew upgrade`: la carpeta de antes se va y el link pasa a la nueva
  program(at('1.4.5'), 'exit 0')
  rmSync(`${brew}/opt/bun`)
  symlinkSync('../Cellar/bun/1.4.5', `${brew}/opt/bun`)
  expect(stableBun(at('1.4.4'))).toBe(at('1.4.4')) // el link lleva a otro
  rmSync(`${brew}/Cellar/bun/1.4.4`, { recursive: true })
  expect(existsSync(kept)).toBe(true)

  expect(stableBun('/Users/x/.bun/bin/bun')).toBe('/Users/x/.bun/bin/bun')
})

test('el manifiesto declara el mismo LaunchAgent y «Activo» lo pone y lo quita', () => {
  const m = Bun.TOML.parse(
    readFileSync(join(import.meta.dir, '../pulse-term-plugin.toml'), 'utf8'),
  ) as Record<string, any>
  expect(m.daemon).toEqual({ label: LABEL })
  expect(m.enable).toEqual(['<bin>', 'self', 'enable'])
  expect(m.disable).toEqual(['<bin>', 'self', 'disable'])
})

test('enable reemplaza al que corre suelto y lo que deja arranca con lo que da launchd; disable lo quita', async () => {
  const loose = await daemon([process.execPath, '--no-env-file', MAIN, 'daemon'])
  let s = await selfStatus()
  expect(s.enabled).toBe(false)
  expect(s.problems.join()).toContain('corre suelto')

  const on = await cli('self', 'enable')
  expect(on.stderr).toBe('')
  expect(pidAlive(loose.pid as number)).toBe(false)
  expect(calls()).toEqual([`bootout gui/${UID}/${LABEL}`, `bootstrap gui/${UID} ${file()}`])
  const text = readFileSync(file(), 'utf8')
  expect(text).not.toContain(RUNNER_TOKEN)
  s = await selfStatus()
  expect(s.enabled).toBe(true)
  expect(s.problems.join()).toContain('no corre') // el launchctl falso no lo arrancó

  // launchd: los argumentos del plist, con el PATH corto y desde /
  const array = /<array>([\s\S]*?)<\/array>/.exec(text)?.[1] ?? ''
  const d = await daemon([...array.matchAll(/<string>(.*)<\/string>/g)].map((m) => m[1] as string))
  s = await selfStatus()
  expect(s.problems.join()).not.toMatch(/no corre|suelto/)

  expect((await cli('self', 'disable')).status).toBe(0)
  expect(existsSync(file())).toBe(false)
  expect(pidAlive(d.pid as number)).toBe(false)
  expect(calls().at(-1)).toBe(`bootout gui/${UID}/${LABEL}`)
})

test('con el PATH de launchd encuentra gh y el pulse-agent de la app', async () => {
  const missing = await selfStatus()
  expect(missing.problems.join()).toContain('no está pulse-agent')
  program(join(dir, '.local/bin/gh'), 'exit 0')
  program(join(dir, 'Applications/PulseTerm.app/Contents/MacOS/pulse-agent'), 'exit 0')
  expect((await selfStatus()).problems).toEqual([])
})

test('un plist que apunta a un checkout que ya no está es un problema', async () => {
  mkdirSync(join(dir, 'agents'))
  writeFileSync(file(), plist({ bun: process.execPath, main: `${dir}/a & b/main.ts`, log: '/l' }))
  const s = await selfStatus()
  expect(s.enabled).toBe(true)
  expect(s.problems.join()).toContain(`${dir}/a & b/main.ts, que ya no existe`)
})
