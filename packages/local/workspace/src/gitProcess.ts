/**
 * Corre un git de solo lectura (`gitRead.ts`) con topes: sin shell, con el env de `gitEnv`, la
 * salida cortada en `outputBytes` y un plazo. El proceso nace en su propio grupo (`detached`):
 * pasado el plazo o el tope, se mata el grupo entero, no sólo git.
 */
import { spawn } from 'node:child_process'
import { realpathSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import {
  GIT_LIMITS,
  GIT_PREFIX,
  gitEnv,
  gitVersionOk,
  MIN_GIT_VERSION,
  scrubStderr,
} from './gitRead.js'

export interface GitReadResult {
  stdout: string
  /** La salida pasó el tope y se cortó. */
  truncated: boolean
}

export interface GitReadLimits {
  outputBytes?: number
  timeoutMs?: number
}

/** Dónde puede estar el git del sistema: nunca una carpeta del usuario. */
const SYSTEM_GIT = ['/usr/bin/git', '/bin/git']

let gitPath: string | undefined

/**
 * El git del sistema por ruta absoluta: de root y sin escritura para el grupo ni otros (ni el
 * agente ni otro usuario pueden reemplazarlo). Se mira una vez; sin uno así, falla cerrado.
 */
export function systemGit(candidates: readonly string[] = SYSTEM_GIT): string {
  if (gitPath && candidates === SYSTEM_GIT) return gitPath
  for (const candidate of candidates) {
    try {
      const real = realpathSync(candidate)
      const stat = statSync(real)
      if (stat.isFile() && stat.uid === 0 && (stat.mode & 0o022) === 0) {
        if (candidates === SYSTEM_GIT) gitPath = real
        return real
      }
    } catch {
      // no está: el siguiente
    }
  }
  throw new Error(
    `las git_* necesitan el git del sistema (${candidates.join(' o ')}, de root y no escribible)`,
  )
}

/** `git <GIT_PREFIX> <args>` en `dir`. Tira con el stderr (recortado) si git sale distinto de 0. */
export function runGitRead(
  dir: string,
  args: readonly string[],
  limits: GitReadLimits = {},
): Promise<GitReadResult> {
  const outputBytes = limits.outputBytes ?? GIT_LIMITS.outputBytes
  const timeoutMs = limits.timeoutMs ?? GIT_LIMITS.timeoutMs
  return new Promise((resolve, reject) => {
    const child = spawn(systemGit(), [...GIT_PREFIX, ...args], {
      cwd: dir,
      env: gitEnv(dir),
      shell: false,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const out: Buffer[] = []
    let size = 0
    let truncated = false
    let stderr = ''
    let timedOut = false
    const killGroup = () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }
    const timer = setTimeout(() => {
      timedOut = true
      killGroup()
    }, timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => {
      if (truncated) return
      const room = outputBytes - size
      if (chunk.length >= room) {
        out.push(chunk.subarray(0, room))
        size = outputBytes
        truncated = true
        killGroup()
        return
      }
      out.push(chunk)
      size += chunk.length
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8')
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (timedOut) {
        reject(new Error(`git pasó su plazo (${Math.round(timeoutMs / 1000)} s): se cortó`))
        return
      }
      const stdout = Buffer.concat(out).toString('utf8')
      if (truncated) return resolve({ stdout, truncated })
      if (code !== 0) {
        const why = scrubStderr(stderr.trim(), [dir, realOf(dir)], RUNNER_PREFIXES).slice(0, 1000)
        reject(new Error(why || `git salió con ${code}`))
        return
      }
      resolve({ stdout, truncated: false })
    })
  })
}

/** Carpetas del runner que no tienen que llegar al modelo, aunque tengan espacios. */
const RUNNER_PREFIXES = [homedir(), tmpdir(), realOf(homedir()), realOf(tmpdir())]

let versionCheck: Promise<void> | undefined

/** Que el git del host alcance `MIN_GIT_VERSION`; se mira una vez. Falla cerrado. */
export function assertGitVersion(dir: string): Promise<void> {
  versionCheck ??= runGitRead(dir, ['version'])
    .then(({ stdout }) => {
      if (!gitVersionOk(stdout)) {
        throw new Error(
          `las git_* necesitan git ${MIN_GIT_VERSION.join('.')} o más (hay: ${stdout.trim() || 'desconocido'})`,
        )
      }
    })
    .catch((err: unknown) => {
      versionCheck = undefined
      throw err
    })
  return versionCheck
}

function realOf(dir: string): string {
  try {
    return realpathSync(dir)
  } catch {
    return dir
  }
}
