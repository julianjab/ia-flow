import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cliEnv, isCliSecret } from '../sessions/CliSession.js'
import { PrintLauncher } from '../sessions/PrintLauncher.js'
import { TmuxLauncher } from '../sessions/TmuxLauncher.js'

// Las credenciales que el CLI (y lo que el agente corra con él) no puede heredar.
const SECRETS = {
  IA_FLOW_HOST_TOKEN: 'shared-host-token-SECRET',
  IA_FLOW_HOST_GITHUB_TOKEN: 'gho_host_identity_SECRET',
  IA_FLOW_HOST_SOMETHING_NEW: 'future-host-SECRET',
  IA_FLOW_API_TOKEN: 'web-api-token-SECRET',
  IA_FLOW_WEBHOOK_SECRET: 'webhook-SECRET',
  ANTHROPIC_API_KEY: 'sk-ant-SECRET',
}
const KEPT = { IA_FLOW_HOME: '/tmp/ia-flow-home', SOME_TOOL_SETTING: 'ok' }
/** Lo que no puede aparecer en ningún ambiente del CLI, venga de donde venga. */
const FORBIDDEN =
  /^(IA_FLOW_HOST_|IA_FLOW_[A-Z0-9_]*(TOKEN|SECRET|KEY|PASSWORD|PEM)|ANTHROPIC_API_KEY=)/m

let saved: NodeJS.ProcessEnv
let dir: string
beforeEach(() => {
  saved = { ...process.env }
  Object.assign(process.env, SECRETS, KEPT)
  dir = mkdtempSync(join(tmpdir(), 'cli-env-'))
})
afterEach(() => {
  for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name]
  Object.assign(process.env, saved)
})

/** Un `claude` falso: escribe su ambiente y el de un hijo suyo (lo que correría el agente). */
function fakeClaude(): { bin: string; own: string; child: string } {
  const own = join(dir, 'own.env')
  const child = join(dir, 'child.env')
  const bin = join(dir, 'claude')
  writeFileSync(bin, `#!/bin/sh\nenv > '${own}'\nsh -c 'env' > '${child}'\ncat >/dev/null\n`)
  chmodSync(bin, 0o755)
  return { bin, own, child }
}

function expectClean(text: string): void {
  expect(text).not.toMatch(FORBIDDEN)
  for (const value of Object.values(SECRETS)) expect(text).not.toContain(value)
}

describe('cliEnv', () => {
  it('saca las credenciales de ia-flow y ANTHROPIC_API_KEY, y deja lo demás', () => {
    const env = cliEnv()
    for (const name of Object.keys(SECRETS)) expect(env[name]).toBeUndefined()
    expect(env.IA_FLOW_HOME).toBe(KEPT.IA_FLOW_HOME)
    expect(env.SOME_TOOL_SETTING).toBe('ok')
    expect(env.PATH).toBe(process.env.PATH)
  })

  it('ninguna IA_FLOW_* con cara de secreto pasa, aunque sea nueva', () => {
    for (const name of [
      'IA_FLOW_NEW_TOKEN',
      'IA_FLOW_X_SECRET',
      'IA_FLOW_APP_PRIVATE_KEY',
      'IA_FLOW_HOST_X',
    ]) {
      expect(isCliSecret(name)).toBe(true)
    }
    for (const name of ['IA_FLOW_HOME', 'IA_FLOW_SERVER_PORT', 'PATH']) {
      expect(isCliSecret(name)).toBe(false)
    }
  })
})

describe('el ambiente del proceso claude y de sus hijos', () => {
  it('print: ni el CLI ni lo que corre heredan las credenciales', async () => {
    const { bin, own, child } = fakeClaude()
    const prompt = join(dir, 'prompt.md')
    writeFileSync(prompt, 'hola')
    const session = await new PrintLauncher().launch({
      bin,
      argv: [],
      promptFile: prompt,
      cwd: dir,
      label: `t-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
    })
    await session.exited
    expectClean(readFileSync(own, 'utf-8'))
    expectClean(readFileSync(child, 'utf-8'))
    expect(readFileSync(own, 'utf-8')).toContain('IA_FLOW_HOME=/tmp/ia-flow-home')
  })

  const hasTmux = (() => {
    try {
      execFileSync('tmux', ['-V'], { stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  })()

  describe.skipIf(!hasTmux)('tmux', () => {
    const tmux = (args: string[], env: NodeJS.ProcessEnv = process.env) =>
      execFileSync('tmux', args, { env, encoding: 'utf-8' })
    let socketDir: string
    beforeEach(() => {
      // Un servidor tmux propio del test (no el de quien lo corre).
      socketDir = mkdtempSync(join(tmpdir(), 'tmux-'))
      process.env.TMUX_TMPDIR = socketDir
      delete process.env.TMUX
    })
    afterEach(() => {
      try {
        tmux(['kill-server'], { ...process.env, TMUX_TMPDIR: socketDir })
      } catch {
        // ya no estaba
      }
    })

    async function launchAndWait(): Promise<{
      own: string
      child: string
      ps: string
      global: string
    }> {
      const { bin, own, child } = fakeClaude()
      const prompt = join(dir, 'prompt.md')
      writeFileSync(prompt, 'hola')
      const launcher = new TmuxLauncher({ trustWatchMs: 0, pollMs: 50 })
      const session = await launcher.launch({
        bin,
        argv: [],
        promptFile: prompt,
        cwd: dir,
        label: `t-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
      })
      for (let i = 0; i < 100 && !existsSync(child); i++)
        await new Promise((r) => setTimeout(r, 50))
      const ps = execFileSync('ps', ['-axww', '-o', 'command'], { encoding: 'utf-8' })
      // Antes de cerrar: con la última sesión se va el servidor.
      const global = tmux(['show-environment', '-g'])
      await session.close()
      return { own: readFileSync(own, 'utf-8'), child: readFileSync(child, 'utf-8'), ps, global }
    }

    it('un servidor que arranca el launcher no tiene las credenciales, y no pasan por la línea de comandos', async () => {
      const { own, child, ps, global } = await launchAndWait()
      expectClean(own)
      expectClean(child)
      for (const value of Object.values(SECRETS)) expect(ps).not.toContain(value)
      for (const value of Object.values(SECRETS)) expect(global).not.toContain(value)
    })

    it('con un shell de login que no entiende unset (fish, nushell), igual salen', async () => {
      // Un "shell" que saltea el `unset …;` del principio y corre el resto: así fallaría fish.
      const fake = join(dir, 'noposix-shell')
      writeFileSync(
        fake,
        `#!/bin/sh\n[ "$1" = "-lc" ] || exit 1\nexec /bin/sh -c "$(printf '%s' "$2" | sed 's/^unset [^;]*; //')"\n`,
      )
      chmodSync(fake, 0o755)
      process.env.SHELL = fake
      // Con un comando que sigue vivo: con el shell de mentira, la sesión moría al toque y el
      // servidor se apagaba justo cuando el launcher creaba la suya («Command failed», a veces).
      tmux(['new-session', '-d', '-s', 'otro', 'sleep 60'], { ...process.env })
      const { own, child } = await launchAndWait()
      expectClean(own)
      expectClean(child)
    })

    it('un servidor que ya estaba (arrancado con las credenciales): el unset las saca antes del CLI', async () => {
      // Lo arranca "otro" proceso con su ambiente entero: el global del servidor las tiene.
      tmux(['new-session', '-d', '-s', 'otro'], { ...process.env })
      expect(tmux(['show-environment', '-g'])).toContain(SECRETS.IA_FLOW_HOST_TOKEN)
      const { own, child, ps } = await launchAndWait()
      expectClean(own)
      expectClean(child)
      for (const value of Object.values(SECRETS)) expect(ps).not.toContain(value)
    })
  })
})
