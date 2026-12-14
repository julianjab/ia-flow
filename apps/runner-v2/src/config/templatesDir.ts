/**
 * Dónde están las plantillas de proyecto (`app: { templates }`), en este orden:
 *
 *   1. `IA_FLOW_TEMPLATES_DIR`, si está: un deploy trae las suyas.
 *   2. `apps/runner-v2/templates/`, corriendo desde el repo (desarrollo, tests).
 *   3. En el bundle de release (un solo `runner.js`, sin carpeta al lado): las embebidas
 *      (`templateFiles.ts`), materializadas en `<IA_FLOW_HOME>/templates/<hash>/`.
 *
 * La carpeta materializada se nombra por el hash de su contenido: si ya está, no se reescribe; se
 * arma en un tmp hermano y se renombra (dos procesos a la vez no se pisan), y se borran las de
 * otros hashes para que cada release no sume una carpeta.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createLogger } from '@ia-flow/telemetry'
import { expandHome, runnerHome } from './runnerHome.js'
import { TEMPLATE_FILES } from './templateFiles.js'

const log = createLogger('runner-templates')

/** La carpeta del repo, sólo corriendo desde el fuente: en el bundle, `import.meta.dir` es la del
 *  `runner.js` y `../../templates` sería cualquier cosa. */
export const REPO_TEMPLATES_DIR: string | undefined = import.meta.path.endsWith('.ts')
  ? resolve(import.meta.dir, '..', '..', 'templates')
  : undefined

const HASH_DIR = /^[0-9a-f]{12}$/

/** sha256 corto del mapa de archivos (claves ordenadas). */
export function templatesHash(files: Readonly<Record<string, string>>): string {
  const hasher = new Bun.CryptoHasher('sha256')
  for (const key of Object.keys(files).sort()) hasher.update(`${key}\0${files[key]}\0`)
  return hasher.digest('hex').slice(0, 12)
}

/** Escribe `files` en `<root>/<hash>/` si no está; de los otros hashes conserva el más reciente. Devuelve
 *  la carpeta. */
export function materializeTemplates(
  files: Readonly<Record<string, string>>,
  root: string,
): string {
  const hash = templatesHash(files)
  const dir = join(root, hash)
  if (!existsSync(dir)) {
    mkdirSync(root, { recursive: true })
    const tmp = join(root, `.${hash}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`)
    try {
      for (const [path, content] of Object.entries(files)) {
        const target = join(tmp, path)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, content)
      }
      mkdirSync(tmp, { recursive: true })
      try {
        renameSync(tmp, dir)
        log.info(`plantillas materializadas en ${dir}`)
      } catch (err) {
        // Otro proceso la armó primero: la suya vale lo mismo (mismo hash).
        if (!existsSync(dir)) throw err
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }
  // La de ahora queda marcada como la última usada; de las demás se conserva la más reciente: en
  // un rolling deploy conviven dos versiones sobre el mismo IA_FLOW_HOME, y la vieja sigue leyendo
  // la suya hasta que termina. Las anteriores a esas dos se borran.
  const now = new Date()
  utimesSync(dir, now, now)
  const others = readdirSync(root)
    .filter((entry) => entry !== hash && HASH_DIR.test(entry))
    .map((entry) => ({ entry, mtime: statSync(join(root, entry)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  for (const { entry } of others.slice(1)) {
    rmSync(join(root, entry), { recursive: true, force: true })
  }
  return dir
}

export interface TemplatesDirOptions {
  /** La carpeta del repo (default `REPO_TEMPLATES_DIR`); `undefined`, como en el bundle. */
  repoDir?: string | undefined
  /** Las embebidas (default `TEMPLATE_FILES`). */
  files?: Readonly<Record<string, string>>
}

/** La carpeta de plantillas a usar (ver arriba). */
export function templatesDir(
  env: Record<string, string | undefined> = process.env,
  options: TemplatesDirOptions = {},
): string {
  const override = env.IA_FLOW_TEMPLATES_DIR?.trim()
  if (override) return resolve(expandHome(override))
  const repoDir = 'repoDir' in options ? options.repoDir : REPO_TEMPLATES_DIR
  if (repoDir && existsSync(repoDir)) return repoDir
  return materializeTemplates(options.files ?? TEMPLATE_FILES, join(runnerHome(env), 'templates'))
}
