/**
 * El LaunchAgent de pulse-iaflowd (pulse-term/T1469), como el de pulse-slackd: tiene que estar arriba siempre, así
 * que arranca con la sesión y `KeepAlive` lo relanza si se cae. pulse-termd no lo arranca. Antes «Activo» lo lanzaba
 * suelto y un reinicio de la Mac lo dejaba apagado sin avisar.
 *
 * Corre `bun --no-env-file <main.ts> daemon` con rutas absolutas (la de bun, sin su versión: `stableBun`), desde el checkout donde se corrió `self enable`.
 * Los tests no tocan los LaunchAgents de Julián: `PULSE_IAFLOW_LAUNCH_AGENTS` y `PULSE_IAFLOW_LAUNCHCTL` apuntan a
 * una carpeta y un launchctl falsos.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const LABEL = 'dev.julianjab.pulse-iaflowd'

/** Lo que va al daemon si está puesto al correr `enable`. Nunca `IA_FLOW_API_TOKEN`: el plist es un archivo legible. */
const PASSED = ['PULSE_IAFLOW_HOME', 'PULSE_IAFLOW_SOCK', 'IA_FLOW_API_URL']

const agentsDir = () =>
  process.env.PULSE_IAFLOW_LAUNCH_AGENTS ?? join(homedir(), 'Library/LaunchAgents')
const launchctl = () => process.env.PULSE_IAFLOW_LAUNCHCTL ?? '/bin/launchctl'
const domain = () => `gui/${process.getuid?.() ?? 501}`
export const plistPath = () => join(agentsDir(), `${LABEL}.plist`)

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/**
 * La ruta de `bun` que sobrevive a actualizarlo. Homebrew lo deja en `Cellar/bun/<versión>/bin/bun`, y al actualizar
 * borra esa carpeta: `opt/bun` es su link a la que esté instalada. Sin ese link, o si lleva a otro bun, la misma.
 */
export function stableBun(exec: string): string {
  const m = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/(.+)$/.exec(exec)
  if (!m) return exec
  const link = `${m[1]}/opt/${m[2]}/${m[3]}`
  try {
    return realpathSync(link) === realpathSync(exec) ? link : exec
  } catch {
    return exec
  }
}

/** El plist. Puro. */
export function plist(p: {
  bun: string
  main: string
  log: string
  env?: Record<string, string>
}): string {
  const env = Object.entries(p.env ?? {})
  const vars = env.map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>\n`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(p.bun)}</string>
    <string>--no-env-file</string>
    <string>${xml(p.main)}</string>
    <string>daemon</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(p.log)}</string>
  <key>StandardErrorPath</key><string>${xml(p.log)}</string>
${env.length ? `  <key>EnvironmentVariables</key>\n  <dict>\n${vars}  </dict>\n` : ''}</dict>
</plist>
`
}

function ctl(args: string[]): { status: number | null; out: string } {
  const r = spawnSync(launchctl(), args, { encoding: 'utf8', timeout: 10_000 })
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }
}

const bootout = () => ctl(['bootout', `${domain()}/${LABEL}`])

/** `bootstrap`, con reintentos mientras el de antes termina de salir (~7 s). */
async function bootstrap(): Promise<void> {
  let r = ctl(['bootstrap', domain(), plistPath()])
  for (let i = 0; r.status !== 0 && i < 30; i++) {
    await Bun.sleep(250)
    r = ctl(['bootstrap', domain(), plistPath()])
  }
  if (r.status !== 0) throw new Error(`launchctl bootstrap: ${r.out || `salió con ${r.status}`}`)
}

/**
 * Pone el LaunchAgent y lo arranca. `stopLoose` para el daemon que corra suelto (`daemon --detach`, o a mano): con su
 * lock tomado, el de launchd saldría con «ya corre» una y otra vez.
 */
export async function enable(o: {
  main: string
  home: string
  stopLoose: () => Promise<unknown>
}): Promise<string> {
  mkdirSync(o.home, { recursive: true, mode: 0o700 })
  mkdirSync(agentsDir(), { recursive: true })
  bootout()
  await o.stopLoose()
  const env = Object.fromEntries(
    PASSED.flatMap((k) => (process.env[k] ? [[k, process.env[k] as string]] : [])),
  )
  const log = join(o.home, 'launchd.log')
  writeFileSync(plistPath(), plist({ bun: stableBun(process.execPath), main: o.main, log, env }))
  await bootstrap()
  return `pulse-iaflowd queda como LaunchAgent (${o.main})`
}

/** Lo baja, quita el plist y para el que corra suelto: «Inactivo» es que no corre ninguno. */
export async function disable(stopLoose: () => Promise<unknown>): Promise<string> {
  bootout()
  rmSync(plistPath(), { force: true })
  await stopLoose()
  return 'pulse-iaflowd ya no es un LaunchAgent (no queda corriendo)'
}

/** Si está puesto, y qué le pasa (el bun o el `main.ts` del plist ya no existe). */
export function state(): { enabled: boolean; problem?: string } {
  if (!existsSync(plistPath())) return { enabled: false }
  const args = /<array>([\s\S]*?)<\/array>/.exec(readFileSync(plistPath(), 'utf8'))?.[1] ?? ''
  const gone = [...args.matchAll(/<string>(\/[^<]*)<\/string>/g)]
    .map((m) => unxml(m[1] as string))
    .find((p) => !existsSync(p))
  if (!gone) return { enabled: true }
  return {
    enabled: true,
    problem: `el LaunchAgent corre ${gone}, que ya no existe: «pulse-iaflow self enable» otra vez`,
  }
}
