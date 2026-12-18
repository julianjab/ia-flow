/**
 * Los servidores MCP que el repo de la corrida define en un `.mcp.json`: el del worktree y los de
 * las carpetas de arriba, porque el CLI también los lee. Con `rejectProjectMcp`, todos van a
 * `disabledMcpjsonServers` del `--settings` de la sesión: el CLI no los lanza ni pregunta por
 * ellos, y siguen los MCP de la corrida (`--mcp-config`) y los del propio host (su config de
 * usuario y sus plugins). Un MCP del repo es código del repo que corre al arrancar.
 *
 * Falla cerrado: un `.mcp.json` que es un symlink, que no se puede leer o que no es JSON válido
 * hace fallar el lanzamiento con el motivo, en vez de dejar al CLI decidir qué hacer con él. Uno
 * que no es del usuario del host (en `/tmp`, de otro usuario) no lo puede romper: si está bien
 * se rechazan sus servidores igual, y si no, se ignora.
 *
 * No cubre lo demás que el repo define para el CLI en `.claude/settings.json` (`hooks`,
 * `statusLine`, `apiKeyHelper`, plugins): eso corre igual al aceptar la confianza.
 */
import { lstat, readFile, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'

export const MCP_JSON = '.mcp.json'

/**
 * Los nombres de servidores de los `.mcp.json` desde `cwd` hacia arriba. Parte del `realpath` de
 * `cwd` (las carpetas de arriba son reales: no se sigue un symlink afuera) y se corta en
 * `stopAt` (default: el home, si `cwd` vive adentro; si no, la raíz).
 */
export async function projectMcpServers(
  cwd: string,
  stopAt = homedir(),
  /** El usuario del host: un `.mcp.json` de otro no hace fallar (los tests lo cambian). */
  uid = process.getuid?.(),
): Promise<string[]> {
  const start = await realpath(cwd)
  const limit = await realpath(stopAt).catch(() => stopAt)
  const insideLimit = !relative(limit, start).startsWith('..')
  const names = new Set<string>()
  for (let dir = start; ; dir = dirname(dir)) {
    for (const name of await serversOf(join(dir, MCP_JSON), uid)) names.add(name)
    if ((insideLimit && dir === limit) || dirname(dir) === dir) break
  }
  return [...names]
}

/** Los de `path`. Si el archivo no es del usuario del host, un problema no hace fallar: se ignora
 *  (no lo controla, y no puede tumbar todas las corridas). */
async function serversOf(path: string, uid: number | undefined): Promise<string[]> {
  const owner = await lstat(path).then(
    (stat) => stat.uid,
    () => undefined,
  )
  const mine = owner === undefined || uid === undefined || owner === uid
  return mine ? serversIn(path) : serversIn(path).catch(() => [])
}

/** Los servidores de un `.mcp.json`; ninguno si no existe. Tira si no es un archivo común legible
 *  con `{ mcpServers: { … } }`. */
async function serversIn(path: string): Promise<string[]> {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
    throw new Error(`no pude leer ${path}: ${error.code ?? error.message}`)
  })
  if (!stat) return []
  if (stat.isSymbolicLink()) throw new Error(`${path} es un symlink: no lo sigo`)
  if (!stat.isFile()) throw new Error(`${path} no es un archivo`)
  let doc: unknown
  try {
    doc = JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    throw new Error(`${path} no es JSON válido: ${(error as Error).message}`)
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    throw new Error(`${path} no es un objeto`)
  }
  const servers = (doc as Record<string, unknown>).mcpServers
  if (servers === undefined) return []
  if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) {
    throw new Error(`${path}: mcpServers no es un objeto`)
  }
  return Object.keys(servers)
}
