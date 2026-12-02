/**
 * `GET /api/stream` del runner: SSE con `data: <RunnerStreamEvent>` y `: ping` cada 25 s. Lo lee
 * en un bucle que reconecta con backoff y avisa cuándo está abierto y cuándo se cayó: con eso el
 * daemon sabe si el runner está «en vivo», «caído» o «lento» (sin pings).
 */
import { type RunnerStreamEvent, RunnerStreamEventSchema } from '@ia-flow/shared'

/** Corta las líneas `data:` de un trozo de SSE; devuelve los eventos completos y lo que sobra. */
export function parseSse(buffer: string): { events: string[]; rest: string; pings: number } {
  const events: string[] = []
  let pings = 0
  const blocks = buffer.split(/\r?\n\r?\n/)
  const rest = blocks.pop() ?? ''
  for (const block of blocks) {
    const data: string[] = []
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith(':')) pings++
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
    }
    if (data.length) events.push(data.join('\n'))
  }
  return { events, rest, pings }
}

export type StreamHandlers = {
  onOpen: () => void
  onEvent: (e: RunnerStreamEvent) => void
  /** Cayó (o no pudo abrir); `delayMs` es cuánto espera antes del próximo intento. */
  onDown: (reason: string, delayMs: number) => void
  /** El runner rechazó el token (401/403): no se reintenta hasta `restart()`. */
  onRejected?: (reason: string) => void
  /** Llegó algo (un ping o un evento): para medir si está lento. */
  onBeat?: () => void
}

export type StreamOptions = {
  url: string
  headers: () => Promise<Record<string, string>>
  fetchImpl?: typeof fetch
  /** Sin nada en este tiempo (ni ping), se corta y reconecta. */
  idleMs?: number
  maxDelayMs?: number
}

/** Lee el stream hasta `stop()`. */
export function followStream(
  opts: StreamOptions,
  h: StreamHandlers,
): { stop: () => void; restart: () => void } {
  const fetchImpl = opts.fetchImpl ?? fetch
  let stopped = false
  let rejected = false
  let controller: AbortController | null = null
  let delay = 1000
  const max = opts.maxDelayMs ?? 30_000
  const idle = opts.idleMs ?? 90_000

  const loop = async () => {
    while (!stopped) {
      controller = new AbortController()
      let reason = 'el runner cerró el stream'
      let timer: ReturnType<typeof setTimeout> | null = null
      const arm = () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => controller?.abort(new Error('sin pings')), idle)
      }
      try {
        // el tope corre desde antes de pedir: un runner que no contesta ni las cabeceras también cae
        arm()
        const res = await fetchImpl(`${opts.url}/api/stream`, {
          headers: { ...(await opts.headers()), accept: 'text/event-stream' },
          signal: controller.signal,
        })
        if (res.status === 401 || res.status === 403) {
          if (timer) clearTimeout(timer)
          rejected = true
          h.onRejected?.(
            `token inválido (${res.status}): revisa IA_FLOW_API_TOKEN, ~/.config/ia-flow/token o el Llavero`,
          )
          return
        }
        if (!res.ok || !res.body) throw new Error(`GET /api/stream → ${res.status}`)
        h.onOpen()
        delay = 1000
        arm()
        const reader = res.body.getReader()
        const dec = new TextDecoder()
        let buf = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          const { events, rest, pings } = parseSse(buf)
          buf = rest
          if (events.length || pings) {
            arm()
            h.onBeat?.()
          }
          for (const raw of events) {
            try {
              const parsed = RunnerStreamEventSchema.safeParse(JSON.parse(raw))
              if (parsed.success) h.onEvent(parsed.data)
            } catch {}
          }
        }
      } catch (err) {
        const e = controller?.signal.reason ?? err
        reason = stopped ? 'parado' : (e as Error).message || String(e)
      } finally {
        if (timer) clearTimeout(timer)
      }
      if (stopped) return
      h.onDown(reason, delay)
      await new Promise((r) => setTimeout(r, delay))
      delay = Math.min(max, delay * 2)
    }
  }
  void loop()
  return {
    stop: () => {
      stopped = true
      controller?.abort()
    },
    /** Vuelve a intentar tras un token rechazado (otro token, `refresh`). */
    restart: () => {
      if (!rejected || stopped) return
      rejected = false
      delay = 1000
      void loop()
    },
  }
}
