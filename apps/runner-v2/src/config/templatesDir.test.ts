import { afterEach, describe, expect, it } from 'bun:test'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readTemplate } from './RunnerConfig.js'
import { TEMPLATE_FILES } from './templateFiles.js'
import { collectTemplateFiles } from './templateSources.js'
import {
  materializeTemplates,
  REPO_TEMPLATES_DIR,
  templatesDir,
  templatesHash,
} from './templatesDir.js'

const dirs: string[] = []
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ia-flow-templates-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Lo que `readTemplate` deja ver de una plantilla, sin la carpeta. */
function docsOf(dir: string) {
  const template = readTemplate(dir)
  return {
    name: template.name,
    file: template.file,
    settings: template.settings,
    actions: template.actions.map((path) => path.slice(dir.length)),
    spec: JSON.stringify(template.spec()).replaceAll(dir, '<dir>'),
  }
}

describe('las plantillas embebidas', () => {
  it('traen cada archivo de templates/<plantilla>/, sin los tests', () => {
    expect(REPO_TEMPLATES_DIR).toBeDefined()
    expect(TEMPLATE_FILES).toEqual(collectTemplateFiles(REPO_TEMPLATES_DIR as string))
    expect(TEMPLATE_FILES['desarrollo/project.yaml']).toBe(
      readFileSync(join(REPO_TEMPLATES_DIR as string, 'desarrollo', 'project.yaml'), 'utf8'),
    )
    expect(TEMPLATE_FILES['desarrollo/actions/_lib/prd.ts']).toBeDefined()
    expect(Object.keys(TEMPLATE_FILES).some((key) => key.endsWith('.test.ts'))).toBe(false)
  })
})

describe('templatesDir', () => {
  it('IA_FLOW_TEMPLATES_DIR manda', () => {
    const home = tmp()
    expect(templatesDir({ IA_FLOW_TEMPLATES_DIR: '/srv/plantillas', IA_FLOW_HOME: home })).toBe(
      '/srv/plantillas',
    )
    expect(readdirSync(home)).toEqual([])
  })

  it('desde el repo, la carpeta del repo', () => {
    const home = tmp()
    expect(templatesDir({ IA_FLOW_HOME: home })).toBe(REPO_TEMPLATES_DIR as string)
    expect(readdirSync(home)).toEqual([])
  })

  it('sin carpeta (el bundle), materializa las embebidas en IA_FLOW_HOME, una sola vez', () => {
    const home = tmp()
    const dir = templatesDir({ IA_FLOW_HOME: home }, { repoDir: undefined })
    expect(dir).toBe(join(home, 'templates', templatesHash(TEMPLATE_FILES)))
    expect(collectTemplateFiles(dir)).toEqual({ ...TEMPLATE_FILES })

    const before = statSync(join(dir, 'desarrollo', 'project.yaml')).mtimeMs
    const again = templatesDir({ IA_FLOW_HOME: home }, { repoDir: join(home, 'no-existe') })
    expect(again).toBe(dir)
    expect(statSync(join(dir, 'desarrollo', 'project.yaml')).mtimeMs).toBe(before)
    expect(readdirSync(join(home, 'templates'))).toEqual([templatesHash(TEMPLATE_FILES)])
  })

  it('readTemplate carga desarrollo igual de la carpeta materializada que de la del repo', () => {
    const dir = templatesDir({ IA_FLOW_HOME: tmp() }, { repoDir: undefined })
    expect(docsOf(join(dir, 'desarrollo'))).toEqual(
      docsOf(join(REPO_TEMPLATES_DIR as string, 'desarrollo')),
    )
  })
})

describe('materializeTemplates', () => {
  it('conserva la actual y la anterior más reciente (rolling deploy), y no toca lo que no tiene forma de hash', () => {
    const root = tmp()
    mkdirSync(join(root, 'mias'))
    const version = (n: number) => ({ 'demo/project.yaml': `a: ${n}\n` })
    const v1 = materializeTemplates(version(1), root)
    utimesSync(v1, new Date(1_000), new Date(1_000))
    const v2 = materializeTemplates(version(2), root)
    utimesSync(v2, new Date(2_000), new Date(2_000))
    // Con dos versiones, las dos siguen: la nueva arranca mientras la vieja termina.
    expect(readdirSync(root).sort()).toEqual(
      ['mias', templatesHash(version(1)), templatesHash(version(2))].sort(),
    )
    const v3 = materializeTemplates(version(3), root)
    // Con la tercera, la más vieja sale: quedan la actual y la anterior más reciente.
    expect(readdirSync(root).sort()).toEqual(
      ['mias', templatesHash(version(2)), templatesHash(version(3))].sort(),
    )
    expect(readFileSync(join(v3, 'demo', 'project.yaml'), 'utf8')).toBe('a: 3\n')
  })

  it('otro proceso ya la armó: la reusa sin reescribirla', () => {
    const root = tmp()
    const files = { 'demo/project.yaml': 'a: 1\n' }
    const dir = materializeTemplates(files, root)
    const before = statSync(join(dir, 'demo', 'project.yaml')).mtimeMs
    expect(materializeTemplates(files, root)).toBe(dir)
    expect(statSync(join(dir, 'demo', 'project.yaml')).mtimeMs).toBe(before)
    expect(readdirSync(root)).toEqual([templatesHash(files)])
  })
})
