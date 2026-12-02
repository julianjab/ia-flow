/**
 * El lock de instancia de pulse-iaflowd (pulse-term T660): un archivo junto a `control.sock` con el
 * pid del que corre, creado con `wx` (falla si ya está). Uno de un pid que ya no existe quedó de un
 * daemon que murió sin soltarlo y se reemplaza. Sin él, un segundo daemon le borraba el socket al
 * primero y los dos quedaban vivos.
 */
import { closeSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs'

export const lockPath = (socket: string): string => `${socket}.lock`

export const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // EPERM: existe, pero es de otro usuario.
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** El pid que tiene el lock, si está y vive. */
export function lockHolder(path: string, alive = pidAlive): number | null {
  let pid: number
  try {
    pid = Number.parseInt(readFileSync(path, 'utf8'), 10)
  } catch {
    return null
  }
  return Number.isInteger(pid) && pid > 0 && alive(pid) ? pid : null
}

/**
 * Toma el lock para `pid` y devuelve cómo soltarlo (sólo lo borra si sigue siendo suyo). Si lo
 * tiene otro que vive, lanza con `code: 'running'` y su `pid`.
 */
export function takeLock(path: string, pid = process.pid, alive = pidAlive): () => void {
  for (let i = 0; i < 3; i++) {
    try {
      const fd = openSync(path, 'wx', 0o600)
      try {
        writeSync(fd, `${pid}\n`)
      } finally {
        closeSync(fd)
      }
      return () => {
        if (lockHolder(path, () => true) === pid) rmSync(path, { force: true })
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      const other = lockHolder(path, alive)
      if (other !== null && other !== pid)
        throw Object.assign(new Error(`pulse-iaflowd ya corre (pid ${other})`), {
          code: 'running',
          pid: other,
        })
      rmSync(path, { force: true })
    }
  }
  throw new Error(`no pude tomar el lock de pulse-iaflowd: ${path}`)
}
