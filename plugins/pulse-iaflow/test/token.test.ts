/**
 * De dónde sale el token del runner, y que un `.env` del cwd nunca gane (pulse-term T686: bun cargaba
 * ia-flow/.env, con un IA_FLOW_API_TOKEN viejo que le ganaba al del Llavero, y el runner daba 401).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { KEYCHAIN, runnerTokenFrom, TokenError } from '../src/runner/token.js'

const PLUGIN = join(import.meta.dir, '..')
const OLD = 'token-viejo-del-env-de-ia-flow'
const GOOD = 'token-bueno-del-archivo'

describe('la fuente del token', () => {
  let tmp = ''
  afterEach(() => tmp && rmSync(tmp, { recursive: true, force: true }))

  test('primero el entorno, después el archivo, después el Llavero', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'iaflow-token-'))
    const file = join(tmp, 'token')
    const keychain = async (argv: string[]) =>
      argv.join(' ') === KEYCHAIN.join(' ')
        ? { code: 0, stdout: 'del-llavero\n' }
        : { code: 1, stdout: '' }
    const none = join(tmp, 'no-hay')

    expect(
      await runnerTokenFrom({ env: { IA_FLOW_API_TOKEN: ' e ' }, file, run: keychain }),
    ).toEqual({
      token: 'e',
      source: 'env',
    })
    writeFileSync(file, `${GOOD}\n`)
    expect(await runnerTokenFrom({ env: {}, file, run: keychain })).toEqual({
      token: GOOD,
      source: 'file',
    })
    expect(await runnerTokenFrom({ env: {}, file: none, run: keychain })).toEqual({
      token: 'del-llavero',
      source: 'keychain',
    })
    const nada = async () => ({ code: 44, stdout: '' })
    await expect(runnerTokenFrom({ env: {}, file: none, run: nada })).rejects.toBeInstanceOf(
      TokenError,
    )
  })
})

describe('el .env del cwd no cuenta', () => {
  let tmp = ''
  afterEach(() => tmp && rmSync(tmp, { recursive: true, force: true }))

  /** Una carpeta con un `.env` viejo (como la de ia-flow) y un HOME con el token bueno en el archivo. */
  function setup(): { cwd: string; env: Record<string, string> } {
    tmp = mkdtempSync(join(tmpdir(), 'iaflow-envfile-'))
    const cwd = join(tmp, 'repo')
    mkdirSync(cwd)
    writeFileSync(join(cwd, '.env'), `IA_FLOW_API_TOKEN=${OLD}\n`)
    const home = join(tmp, 'home')
    mkdirSync(join(home, '.config', 'ia-flow'), { recursive: true })
    writeFileSync(join(home, '.config', 'ia-flow', 'token'), `${GOOD}\n`)
    const env: Record<string, string> = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: home,
      PULSE_IAFLOW_HOME: join(tmp, 'iaflow'),
      PULSE_IAFLOW_SOCK: join(tmp, 'no.sock'),
    }
    return { cwd, env }
  }

  async function status(argv: string[], cwd: string, env: Record<string, string>) {
    const proc = Bun.spawn(argv, { cwd, env, stdout: 'pipe', stderr: 'pipe' })
    const text = await new Response(proc.stdout).text()
    expect(await proc.exited).toBe(0)
    expect(text).not.toContain(OLD)
    expect(text).not.toContain(GOOD)
    return JSON.parse(text) as { token_source: string | null }
  }

  test('el lanzador corre sin el .env: el token sale del archivo', async () => {
    const { cwd, env } = setup()
    const s = await status(
      [join(PLUGIN, 'bin', 'pulse-iaflow'), 'self', 'status', '--json'],
      cwd,
      env,
    )
    expect(s.token_source).toBe('~/.config/ia-flow/token')
  })

  test('main.ts por su shebang tampoco lo carga', async () => {
    const { cwd, env } = setup()
    const s = await status([join(PLUGIN, 'src', 'main.ts'), 'self', 'status', '--json'], cwd, env)
    expect(s.token_source).toBe('~/.config/ia-flow/token')
  })

  test('sin --no-env-file, bun sí lo cargaba (lo que pasaba antes)', async () => {
    const { cwd, env } = setup()
    const s = await status(
      [process.execPath, join(PLUGIN, 'src', 'main.ts'), 'self', 'status', '--json'],
      cwd,
      env,
    )
    expect(s.token_source).toBe('la variable IA_FLOW_API_TOKEN')
  })
})
