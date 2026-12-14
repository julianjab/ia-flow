#!/usr/bin/env bun
// Smoke test del bundle publicado: que `runner.js` (un solo archivo, sin el repo al lado) arranque
// con `app: { templates: [desarrollo] }` y que las actions de la plantilla carguen.
//
//   bun run scripts/smoke-release-bundle.ts [dist/artifacts/ia-flow-runner.js]
//
// Lo corre `package-release.ts` después del build. Todo offline y en el tmp del sistema:
//
//   1. una base vacía (con el esquema del journal) para `--replay-events`, el modo que monta el
//      engine sin red (el modo sin flags verifica GitHub de verdad);
//   2. `runner.yaml` con `app: { templates: [desarrollo] }` y un `IA_FLOW_HOME` propio → el bundle
//      materializa las plantillas embebidas en `<IA_FLOW_HOME>/templates/<hash>/`;
//   3. la plantilla materializada, copiada como un proyecto (como hace quien la usa) → sus actions
//      `.ts` (y su `_lib/prd.ts`) cargan con los módulos virtuales del bundle.

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const APP_DIR = join(ROOT, 'apps', 'runner-v2')

const RUNNER_YAML = [
  'providers:',
  '  anthropic-api:',
  '    baseUrl: http://127.0.0.1:1',
  'retrospective:',
  '  enabled: false',
  'app:',
  '  templates: [desarrollo]',
  '',
].join('\n')

function run(argv: string[], env: Record<string, string>, cwd?: string): string {
  const proc = Bun.spawnSync(argv, { env: { ...process.env, ...env }, ...(cwd ? { cwd } : {}) })
  const out = `${proc.stdout.toString()}${proc.stderr.toString()}`
  if (proc.exitCode !== 0) throw new Error(`${argv.join(' ')} salió ${proc.exitCode}:\n${out}`)
  return out
}

/** Corre el smoke test contra `runnerJs` y devuelve lo que imprimió cada corrida. */
export function smokeBundle(runnerJs: string): string[] {
  const tmp = mkdtempSync(join(tmpdir(), 'ia-flow-release-smoke-'))
  try {
    const home = join(tmp, 'home')
    const config = join(tmp, 'config')
    const db = join(tmp, 'empty.sqlite')
    mkdirSync(config, { recursive: true })
    // Desde apps/runner-v2: el engine usa los decorators legacy de su tsconfig.
    run(
      [
        'bun',
        '-e',
        `import { Database } from 'bun:sqlite'
import { SqliteDispatchJournal } from '@ia-flow/agent-engine-datasource-sqlite'
const database = new Database(${JSON.stringify(db)}, { create: true })
new SqliteDispatchJournal({ database })
database.close()`,
      ],
      {},
      APP_DIR,
    )
    const env = { IA_FLOW_HOME: home, IA_FLOW_TEMPLATES_DIR: '' }
    const runner = ['bun', 'run', resolve(runnerJs), '--config', config, '--replay-events', db]
    const outputs: string[] = []

    writeFileSync(join(config, 'runner.yaml'), RUNNER_YAML)
    outputs.push(run(runner, env, tmp))
    const hashes = existsSync(join(home, 'templates')) ? readdirSync(join(home, 'templates')) : []
    const materialized = hashes[0] ? join(home, 'templates', hashes[0], 'desarrollo') : ''
    if (hashes.length !== 1 || !existsSync(join(materialized, 'project.yaml'))) {
      throw new Error(`no quedó la plantilla materializada en ${home}/templates: [${hashes}]`)
    }
    outputs.push(`plantillas materializadas: ${materialized}`)

    const project = join(config, 'projects', 'desarrollo')
    cpSync(materialized, project, { recursive: true })
    const file = join(project, 'project.yaml')
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('  # reviewers: [ <login> ]', '  reviewers: [ someone ]'),
    )
    mkdirSync(join(project, 'repos'))
    writeFileSync(
      join(project, 'repos', 'demo.yaml'),
      'name: demo\ngithubOwner: acme\ngithubRepo: demo\n',
    )
    writeFileSync(
      join(config, 'runner.yaml'),
      `${RUNNER_YAML}sources:\n  projects:\n    desarrollo: ./projects/desarrollo/project.yaml\n`,
    )
    outputs.push(run(runner, env, tmp))
    return outputs
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const runnerJs = process.argv[2] ?? join(ROOT, 'dist', 'artifacts', 'ia-flow-runner.js')
  try {
    for (const out of smokeBundle(runnerJs)) console.log(out.trimEnd())
    console.log('✓ smoke del bundle: arranca con app.templates [desarrollo] y sus actions cargan')
  } catch (err) {
    console.error(`✗ smoke del bundle: ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  }
}
