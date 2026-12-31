/**
 * Lo que una pregunta declara para retirarse sola (pulse-term/T1217): el merge de su PR (`ref_done` con `merged`,
 * que manda pulse-flowd) la quita, y la siguiente lectura del runner, que puede ir atrasada, no la vuelve a hacer.
 * Contra el pulse-termd de mentira y, si PulseTerm.app está instalado (o `PULSE_TERMD`), contra uno de verdad en un
 * socket propio de /tmp: nunca el de Julián.
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { ControlClient } from '../src/control.js'
import { PulseSync } from '../src/daemon/pulse-sync.js'
import { buildCards } from '../src/model/cards.js'
import { emptySnapshot, type Snapshot } from '../src/model/snapshot.js'
import { PulseLink } from '../src/pulse/link.js'
import { FakeTermd } from './fake-termd.js'
import { detail, inbox, NOW, PRDS, READY, tasks } from './fixtures.js'

setDefaultTimeout(20_000)

const realTermd = [
  process.env.PULSE_TERMD,
  join(homedir(), 'Applications/PulseTerm.app/Contents/MacOS/pulse-termd'),
].find((p): p is string => !!p && existsSync(p))

async function until(fn: () => unknown, what: string): Promise<void> {
  const end = Date.now() + 8000
  while (!(await fn())) {
    if (Date.now() > end) throw new Error(`no llegó: ${what}`)
    await Bun.sleep(20)
  }
}

function snapshot(): Snapshot {
  const t = tasks()
  return {
    ...emptySnapshot('http://runner'),
    at: NOW,
    cards: buildCards(t, inbox(), new Map(t.tasks.map((x) => [x.ref, detail(x.ref)]))),
  }
}

async function fake(sock: string): Promise<() => void> {
  const f = new FakeTermd(sock)
  await f.start()
  return () => f.stop()
}

async function real(sock: string, dir: string): Promise<() => void> {
  const env = { ...process.env, HOME: dir, SHELL: '/bin/sh', PULSE_TERM_SOCK: sock }
  const child = spawn(realTermd as string, ['--socket', sock], { env, stdio: 'ignore' })
  await until(() => existsSync(sock), 'el socket de pulse-termd')
  return () => child.kill()
}

describe('el merge del PR retira su pregunta', () => {
  for (const [name, start] of [
    ['de mentira', fake],
    ['de verdad', real],
  ] as const)
    test.skipIf(start === real && !realTermd)(`con pulse-termd ${name}`, async () => {
      const dir = mkdtempSync('/tmp/pr-')
      const sock = join(dir, 't.sock')
      const stop = await start(sock, dir)
      const log: string[] = []
      let sync: PulseSync | undefined
      const link = new PulseLink(sock, {
        onAsk: (a) => void sync?.onAsk(a),
        onPanes: () => {},
        onUp: () => {},
      })
      sync = new PulseSync(link, {
        asksPath: null,
        enabled: () => true,
        group: () => '',
        runAction: async () => ({ ok: true, message: '' }),
        prd: async (ref) => PRDS[ref],
        prFacts: async () => READY,
        afterAction: () => {},
        log: (m) => log.push(m),
      })
      const t = await ControlClient.connect(sock, 3000, 'pulse-termd')
      try {
        link.start()
        await until(() => link.up, 'la conexión')
        await sync.sync(snapshot(), NOW)
        const open = async () =>
          ((await t.request('asks')).asks as any[])
            .filter((a) => a.owner === 'iaflow' && !['withdrawn', 'answered'].includes(a.state))
            .map((a) => a.meta.kind)
            .sort()
        expect(await open()).toEqual(['doubt', 'merge', 'prd'])

        const done = (id: string, how: string) =>
          t.request('ref_done', { ref: { kind: 'gh', id }, how })
        // ni un review de ese PR ni el merge de otro
        await done('acme/lh-seller#4861', 'reviewed')
        await done('acme/lh-seller#1', 'merged')
        expect(await open()).toEqual(['doubt', 'merge', 'prd'])

        await done('acme/lh-seller#4861', 'merged')
        expect(await open()).toEqual(['doubt', 'prd'])
        await until(() => sync?.info().length === 2, 'que el plugin la suelte')
        // el runner todavía la da por mergear: no se vuelve a preguntar
        await sync.sync(snapshot(), NOW)
        expect(await open()).toEqual(['doubt', 'prd'])
        // y ninguna quedó sin decir qué hace (`ask_deprecated`)
        expect(log.filter((l) => l.startsWith('pulse-termd,'))).toEqual([])
      } finally {
        link.stop()
        t.close()
        stop()
        rmSync(dir, { recursive: true, force: true })
      }
    })
})
