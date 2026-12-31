/** Dónde se buscan `pulse-agent` y `gh` con el `PATH` corto de launchd (pulse-term/T1470). En carpetas de /tmp. */
import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { pulseAgent } from '../src/daemon/assistant.js'
import { appDirs, findPulseAgent, userPath } from '../src/daemon/programs.js'

const root = mkdtempSync('/tmp/pi-p-')
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** Un programa de mentira en `dir`; devuelve su ruta. */
function program(dir: string, name: string, body = 'exit 0'): string {
  mkdirSync(join(root, dir), { recursive: true })
  const p = join(root, dir, name)
  writeFileSync(p, `#!/bin/sh\n${body}\n`)
  chmodSync(p, 0o755)
  return p
}

describe('findPulseAgent', () => {
  const inApp = program('app', 'pulse-agent')
  const inPath = program('bin', 'pulse-agent')
  const home = join(root, 'home')
  const PATH = join(root, 'bin')

  test('PULSE_AGENT gana, tal cual', () => {
    const env = { PULSE_AGENT: '/no/existe/pulse-agent', PATH }
    expect(findPulseAgent({ env, home, apps: [join(root, 'app')] })).toBe('/no/existe/pulse-agent')
  })

  test('después el de la app, y sólo sin él el del PATH', () => {
    expect(findPulseAgent({ env: { PATH }, home, apps: [join(root, 'app')] })).toBe(inApp)
    expect(findPulseAgent({ env: { PATH }, home, apps: [join(root, 'no')] })).toBe(inPath)
  })

  test('una carpeta con ese nombre no cuenta; en ningún lado, null', () => {
    mkdirSync(join(root, 'raro/pulse-agent'), { recursive: true })
    expect(findPulseAgent({ env: { PATH: '/bin' }, home, apps: [join(root, 'raro')] })).toBe(null)
  })

  test('la app: la del usuario antes que la de toda la Mac', () => {
    expect(appDirs('/Users/x')).toEqual([
      '/Users/x/Applications/PulseTerm.app/Contents/MacOS',
      '/Applications/PulseTerm.app/Contents/MacOS',
    ])
  })
})

test('userPath: las carpetas del usuario al final, sin repetir', () => {
  expect(userPath('/usr/bin:/opt/homebrew/bin', '/Users/x')).toBe(
    '/usr/bin:/opt/homebrew/bin:/Users/x/.local/bin:/usr/local/bin:/Users/x/.cargo/bin',
  )
  expect(userPath(undefined, '/Users/x').startsWith('/Users/x/.local/bin:')).toBe(true)
})

describe('pulseAgent', () => {
  test('lo busca en cada pedido: aparece con el daemon ya corriendo', async () => {
    let bin: string | null = null
    const ask = pulseAgent(() => bin)
    expect(await ask('hola')).toEqual({ ok: false, reason: 'no está pulse-agent' })
    bin = program(
      'luego',
      'pulse-agent',
      `cat >"${root}/pedido"; echo "$*" >"${root}/argv"; exit 1`,
    )
    expect((await ask('hola')).ok).toBe(false)
    expect(await Bun.file(join(root, 'pedido')).text()).toBe('hola')
    expect(await Bun.file(join(root, 'argv')).text()).toStartWith('ask --read-only --json')
  })
})
