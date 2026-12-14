/**
 * Las plantillas de proyecto embebidas: en el bundle de release, el contenido de
 * `apps/runner-v2/templates/**` inlineado por la macro al construir; desde el repo, leído al cargar
 * este módulo. `templatesDir()` las materializa cuando no hay carpeta de plantillas a mano.
 */
import { readTemplateFiles } from './templateSources.js' with { type: 'macro' }

export const TEMPLATE_FILES: Readonly<Record<string, string>> = readTemplateFiles()
