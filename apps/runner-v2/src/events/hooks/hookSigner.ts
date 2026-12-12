/**
 * Con qué firma un paso `http` del lienzo que dice `sign: <fuente>`: la misma firma que verifica
 * `/hooks` (`signature.ts`), con el secreto guardado de esa fuente del runner. Sólo firma con las
 * fuentes de este runner (las de su instalación), y el secreto se lee en cada request: rotarlo no
 * pide recargar nada. El secreto nunca sale de acá: ni a la pipeline ni al log.
 */
import type { HttpSignerLookup } from '@ia-flow/agent-engine-definitions'
import type { HookSources } from './HookSources.js'
import { signHook } from './signature.js'

export function hookSigner(
  sources: () => Pick<HookSources, 'secretOf'>,
  nowS: () => number = () => Math.floor(Date.now() / 1000),
): HttpSignerLookup {
  return (name) => {
    if (sources().secretOf(name) === undefined) return undefined
    return (body) => {
      const secret = sources().secretOf(name)
      if (secret === undefined) throw new Error(`http: la fuente "${name}" ya no existe`)
      const timestamp = String(nowS())
      return {
        'x-ia-flow-timestamp': timestamp,
        'x-ia-flow-signature': signHook(secret, timestamp, body),
      }
    }
  }
}
