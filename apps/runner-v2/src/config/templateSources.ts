/**
 * La MACRO de Bun que embebe las plantillas (`templates/`): `templateFiles.ts` la importa con
 * `with { type: 'macro' }`, así que corre al transpilar. En el bundle de release (`bun build`) su
 * resultado queda inlineado en `runner.js`; desde el árbol de trabajo corre al cargar el módulo y
 * lee los mismos archivos. Un solo camino de código.
 *
 * Sólo se ejecuta como macro: nada del runner la importa en runtime.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

/** `{ "<plantilla>/<ruta relativa>": "<contenido>" }` de cada archivo bajo `root`, sin tests. */
export function collectTemplateFiles(root: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const entry of readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()) {
    const path = join(root, entry)
    const key = entry.split(sep).join('/')
    // Sólo lo que está DENTRO de una plantilla (`templates/<nombre>.test.ts` monta cada una).
    if (!key.includes('/') || key.endsWith('.test.ts') || !statSync(path).isFile()) continue
    files[key] = readFileSync(path, 'utf8')
  }
  return files
}

/** La macro: las plantillas de `apps/runner-v2/templates/`. */
export function readTemplateFiles(): Record<string, string> {
  return collectTemplateFiles(resolve(import.meta.dir, '..', '..', 'templates'))
}
