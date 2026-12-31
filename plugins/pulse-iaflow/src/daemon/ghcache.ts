/** Lo que el runner no publica y se lee con el `gh` de Julián (sólo lectura), guardado un rato por card. */
import { splitRef } from '../model/cards.js'
import { type Exec, GH_TIMEOUT_MS } from '../runner/token.js'

const TTL = 5 * 60_000
/** Cuánto se espera, tras un fallo, para volver a leer uno del que no se sabe nada. */
const FAILED_MS = 30_000

export class GhCache<T> {
  private readonly cache = new Map<string, { at: number; value: T; stamp?: string }>()
  /** Cuándo falló la última lectura de cada uno. */
  private readonly failed = new Map<string, number>()

  constructor(private readonly load: (ref: string) => Promise<T | undefined>) {}

  /**
   * Lo de `ref`, o `undefined` si no se pudo leer; con `fresh`, sin la caché (T661). `stamp`: algo de la card que cambia
   * con ella; lo leído con otro no sirve.
   */
  async get(ref: string, now = Date.now(), fresh = false, stamp?: string): Promise<T | undefined> {
    const hit = this.cache.get(ref)
    if (hit && !fresh && now - hit.at < TTL && hit.stamp === stamp) return hit.value
    const failed = this.failed.get(ref)
    if (!fresh && failed !== undefined && now - failed < FAILED_MS) return undefined
    const value = await this.load(ref)
    if (value) {
      this.cache.set(ref, { at: now, value, stamp: stamp ?? hit?.stamp })
      this.failed.delete(ref)
    } else this.failed.set(ref, now)
    return value
  }
}

/** Corre `query` (con `$owner`, `$name` y `$number`) sobre el repo de `ref`; `undefined` si falló. */
export async function ghQuery(run: Exec, query: string, ref: string, number: number): Promise<any> {
  const [owner, name] = splitRef(ref).repo.split('/')
  const out = await run(
    [
      'gh',
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      '-f',
      `owner=${owner}`,
      '-f',
      `name=${name}`,
      '-F',
      `number=${number}`,
    ],
    GH_TIMEOUT_MS,
  )
  if (out.code !== 0) return undefined
  try {
    return JSON.parse(out.stdout)?.data
  } catch {
    return undefined
  }
}
