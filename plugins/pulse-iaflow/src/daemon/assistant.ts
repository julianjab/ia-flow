/**
 * El asistente de pulse-term para las preguntas (pulse-term/T1176): `pulse-agent ask --read-only --json`
 * desatendido, como lo corre pulse-flow (docs/agent.md de pulse-term, «Desatendido»). Sólo mira: puede leer el PR
 * con `gh`, no corre nada. El pedido va por stdin (`-`), para que lo citado no salga en `ps`; su stderr se tira.
 * Qué pedirle y qué hacer con lo que dice es puro (`pulse/assist.ts`).
 */
import { type Assistant, replyOf } from '../pulse/assist.js'
import { findPulseAgent } from './programs.js'

/** Los topes: `rounds` vueltas (tres por omisión: leer el PR y contestar), un minuto, dos a la vez y hasta 30 s
 *  esperando cupo. */
const agentArgs = (rounds: number) => [
  'ask',
  '--read-only',
  '--json',
  '--max-rounds',
  String(rounds),
  '--max-seconds',
  '60',
  '--slots',
  '2',
  '--wait-slot',
  '30',
]
/** Si el proceso no termina en este tiempo (los topes de arriba más el cupo), se corta: `timeout`. */
const KILL_MS = 120_000

/** Lo busca en cada pedido: instalar o actualizar la app no obliga a reiniciar el daemon. */
export function pulseAgent(find: () => string | null = findPulseAgent): Assistant {
  return async (prompt, rounds = 3) => {
    const bin = find()
    if (!bin) return { ok: false, reason: 'no está pulse-agent' }
    let proc: ReturnType<typeof Bun.spawn>
    try {
      proc = Bun.spawn([bin, ...agentArgs(rounds), '-'], {
        env: process.env,
        stdin: new Response(prompt),
        stdout: 'pipe',
        stderr: 'ignore',
      })
    } catch {
      return { ok: false, reason: `no está ${bin}` }
    }
    let killed = false
    const timer = setTimeout(() => {
      killed = true
      proc.kill()
    }, KILL_MS)
    try {
      const stdout = await new Response(proc.stdout as ReadableStream).text()
      const code = await proc.exited
      return killed ? { ok: false, reason: 'timeout' } : replyOf(code, stdout)
    } finally {
      clearTimeout(timer)
    }
  }
}
