/**
 * Corre un git de solo lectura (`gitRead.ts`) con topes: sin shell, con el env de `gitEnv`, la
 * salida cortada en `outputBytes` y un plazo. El proceso nace en su propio grupo (`detached`):
 * pasado el plazo o el tope, se mata el grupo entero, no sólo git.
 */
import { spawn } from 'node:child_process'
import { GIT_LIMITS, GIT_PREFIX, gitEnv, gitVersionOk, MIN_GIT_VERSION } from './gitRead.js'

export interface GitReadResult {
  stdout: string
  /** La salida pasó el tope y se cortó. */
  truncated: boolean
}

export interface GitReadLimits {
  outputBytes?: number
  timeoutMs?: number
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
    const child = spawn('git', [...GIT_PREFIX, ...args], {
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
        reject(new Error(stderr.trim().slice(0, 1000) || `git salió con ${code}`))
        return
      }
      resolve({ stdout, truncated: false })
    })
  })
}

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
