/**
 * `session:` en el campo del Runner (pulse-term T708, docs/plugins.md de pulse-term, «La forma del campo»): qué cards
 * son de una sesión de pulse-term. Una card es de una sesión si su issue o su PR está en los refs del panel: los que
 * anota el hook de Claude Code en `meta.github.refs` (lo que la sesión creó, tocó o vio) y los que sigue pulse-github
 * (`meta.github_follow.refs`), de cualquiera de sus owners. `session:current` es el panel con foco
 * (`PULSE_TERM_FOCUS`); si no, por id o por nombre, sin mayúsculas, como en pulse-github. Los nombres que se ofrecen
 * los suma la ventana. Puro.
 */
import type { Pane } from './custodia.js'

/** Los paneles de pulse-termd y el del foco: lo que hace falta para leer `session:`. */
export type Sessions = { panes: Pane[]; focus?: string }

const CURRENT = 'current'

const metas = (p: Pane): Record<string, unknown>[] => [
  p.meta ?? {},
  ...Object.values(p.owners ?? {}).map((o) => o?.meta ?? {}),
]

/** `dueño/repo#n` de un ref de `meta.github.refs` (`{ repo, number }`) o de `github_follow.refs` (ya en texto). */
function refOf(r: unknown): string | null {
  if (typeof r === 'string') return /^[^/\s]+\/[^#\s]+#\d+$/.test(r) ? r.toLowerCase() : null
  if (!r || typeof r !== 'object') return null
  const { repo, number } = r as { repo?: unknown; number?: unknown }
  return typeof repo === 'string' && typeof number === 'number' && number > 0
    ? `${repo}#${number}`.toLowerCase()
    : null
}

/** Los refs de un panel, en minúsculas. */
export function refsOf(p: Pane): Set<string> {
  const out = new Set<string>()
  for (const m of metas(p)) {
    for (const key of ['github', 'github_follow']) {
      const refs = (m[key] as { refs?: unknown } | undefined)?.refs
      if (!Array.isArray(refs)) continue
      for (const r of refs) {
        const ref = refOf(r)
        if (ref) out.add(ref)
      }
    }
  }
  return out
}

/**
 * Un nombre en una línea (pulse-term T728): la primera con algo, sin espacios a los lados ni caracteres de control. Lo
 * mismo que `proto::one_line` de pulse-term, por si un pulse-termd viejo manda el nombre con saltos.
 */
export function oneLine(s: string): string {
  const line =
    s
      .split(/\r?\n|\r/)
      .map((l) => l.trim())
      .find((l) => l) ?? ''
  // biome-ignore lint/suspicious/noControlCharactersInRegex: se quitan justamente los de control
  return line.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim()
}

/** El nombre de un panel para `session:`, en una línea. */
export const nameOf = (p: Pane) => oneLine(p.name ?? '')

/** El panel de `session:<sel>`: `current` es el del foco; si no, por id o por nombre, sin mayúsculas. */
export function paneOf(sel: string, s: Sessions): Pane | undefined {
  const want = (sel.toLowerCase() === CURRENT ? s.focus : sel)?.toLowerCase()
  if (!want) return undefined
  return (
    s.panes.find((p) => p.id.toLowerCase() === want) ??
    s.panes.find((p) => nameOf(p).toLowerCase() === want)
  )
}

/** Los refs de `session:<sel>`; vacío si no hay esa sesión (no pasa ninguna card) o no se sabe de las sesiones. */
export function sessionRefs(sel: string, s: Sessions | undefined): Set<string> {
  const p = s ? paneOf(sel, s) : undefined
  return p ? refsOf(p) : new Set()
}

/** Si la card (`ref`, y el de su PR si tiene) está entre `refs`. */
export function inSession(
  refs: Set<string>,
  c: { ref: string; repo?: string; pr?: { number: number } },
): boolean {
  if (refs.has(c.ref.toLowerCase())) return true
  return !!c.pr && !!c.repo && refs.has(`${c.repo}#${c.pr.number}`.toLowerCase())
}

/** Un valor de `session:`: con comillas si tiene espacios. */
export const quoted = (v: string) => (/\s/.test(v) ? `"${v}"` : v)
