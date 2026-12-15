import { describe, expect, it } from 'bun:test'
import { type ProjectChange, ProjectRegistry } from './ProjectRegistry.js'
import type { ProjectConfig } from './RunnerConfig.js'

const project = (id: string) => ({ id, repos: [] }) as unknown as ProjectConfig

describe('ProjectRegistry', () => {
  it('lista los iniciales en orden de alta y los busca por id', () => {
    const registry = new ProjectRegistry([project('a'), project('b')])
    expect(registry.list().map((p) => p.id)).toEqual(['a', 'b'])
    expect(registry.get('b')?.id).toBe('b')
    expect(registry.get('x')).toBeUndefined()
  })

  it('no acepta un id repetido, ni al construir ni al agregar', () => {
    expect(() => new ProjectRegistry([project('a'), project('a')])).toThrow('"a"')
    const registry = new ProjectRegistry([project('a')])
    expect(() => registry.add(project('a'))).toThrow('ya está registrado')
    expect(registry.list()).toHaveLength(1)
  })

  it('agrega al final y saca por id; sacar uno que no está devuelve false', () => {
    const registry = new ProjectRegistry([project('a')])
    registry.add(project('b'))
    expect(registry.list().map((p) => p.id)).toEqual(['a', 'b'])
    expect(registry.remove('a')).toBe(true)
    expect(registry.remove('a')).toBe(false)
    expect(registry.list().map((p) => p.id)).toEqual(['b'])
  })

  it('avisa cada alta y baja a quien escucha, hasta que se desuscribe', () => {
    const registry = new ProjectRegistry([project('a')])
    const changes: ProjectChange[] = []
    const stop = registry.onChange((change) => changes.push(change))
    registry.add(project('b'))
    registry.remove('a')
    registry.remove('nada')
    stop()
    registry.add(project('c'))
    expect(changes.map((c) => ('added' in c ? `+${c.added.id}` : `-${c.removed.id}`))).toEqual([
      '+b',
      '-a',
    ])
  })

  it('la lista devuelta es una copia: modificarla no toca el registro', () => {
    const registry = new ProjectRegistry([project('a')])
    registry.list().push(project('b'))
    expect(registry.list()).toHaveLength(1)
  })

  describe('installationOf', () => {
    const withRepos = (
      id: string,
      repos: string[],
      extra: {
        installationId?: number
        boardKind?: 'issues' | 'projects-v2'
        board?: { owner: string; number: number }
      } = {},
    ) =>
      ({
        id,
        board: { owner: repos[0]?.split('/')[0] ?? '', number: 0 },
        repos: repos.map((ref) => {
          const [githubOwner, githubRepo] = ref.split('/')
          return { name: githubRepo, githubOwner, githubRepo, projectId: id }
        }),
        ...extra,
      }) as unknown as ProjectConfig

    it('un repo es de la instalación del ámbito que lo tiene; sin ámbito, de ninguna', () => {
      const registry = new ProjectRegistry([
        withRepos('yaml', ['acme/one', 'acme/three']),
        withRepos('scope-42', ['acme/one'], { installationId: 42, boardKind: 'issues' }),
        withRepos('scope-77', ['Acme/Two'], { installationId: 77, boardKind: 'projects-v2' }),
      ])
      // El ámbito le gana al proyecto del YAML (que no tiene instalación).
      expect(registry.installationOf('acme', 'one')).toBe(42)
      // Sin distinguir mayúsculas.
      expect(registry.installationOf('ACME', 'two')).toBe(77)
      // `acme` la reclaman dos instalaciones: un repo suyo sin ámbito no es de ninguna.
      expect(registry.installationOf('acme', 'three')).toBeUndefined()
      expect(registry.installationOf('acme', 'nada')).toBeUndefined()
    })

    it('un repo sin ámbito es de la instalación de su cuenta, si una sola la reclama (T212)', () => {
      const registry = new ProjectRegistry([
        withRepos('scope-42', ['acme/one'], { installationId: 42, boardKind: 'issues' }),
        // Un Project sin repos listados: su cuenta es la de su board.
        withRepos('scope-77', [], {
          installationId: 77,
          boardKind: 'projects-v2',
          board: { owner: 'Beta', number: 3 },
        }),
      ])
      expect(registry.installationOf('ACME', 'other')).toBe(42)
      expect(registry.installationOf('beta', 'any')).toBe(77)
      expect(registry.installationOf('gamma', 'any')).toBeUndefined()
    })

    it('entre dos ámbitos, gana el ámbito repo sobre un Project; si no, el primero', () => {
      const registry = new ProjectRegistry([
        withRepos('project-1', ['acme/one'], { installationId: 1, boardKind: 'projects-v2' }),
        withRepos('repo-2', ['acme/one'], { installationId: 2, boardKind: 'issues' }),
        withRepos('project-3', ['acme/two'], { installationId: 3, boardKind: 'projects-v2' }),
        withRepos('project-4', ['acme/two'], { installationId: 4, boardKind: 'projects-v2' }),
      ])
      expect(registry.installationOf('acme', 'one')).toBe(2)
      expect(registry.installationOf('acme', 'two')).toBe(3)
      // En vivo: si el ámbito sale, el repo vuelve al que queda.
      registry.remove('repo-2')
      expect(registry.installationOf('acme', 'one')).toBe(1)
    })
  })

  describe('runsAsRunner', () => {
    const yaml = {
      id: 'yaml',
      board: { owner: 'home', number: 9 },
      repos: [{ name: 'lib', githubOwner: 'shared', githubRepo: 'lib', projectId: 'yaml' }],
    } as unknown as ProjectConfig
    const scope = {
      id: 'scope-42',
      installationId: 42,
      board: { owner: 'acme', number: 0 },
      repos: [{ name: 'one', githubOwner: 'acme', githubRepo: 'one', projectId: 'scope-42' }],
    } as unknown as ProjectConfig

    it('sin ámbitos, todo repo va con el runner (un solo dueño, como antes)', () => {
      const registry = new ProjectRegistry([yaml])
      expect(registry.runsAsRunner('anyone', 'x')).toBe(true)
    })

    it('con ámbitos, sólo las cuentas de los proyectos del YAML: su board y sus repos (T212)', () => {
      const registry = new ProjectRegistry([yaml, scope])
      expect(registry.runsAsRunner('HOME', 'app')).toBe(true)
      expect(registry.runsAsRunner('shared', 'other')).toBe(true)
      expect(registry.runsAsRunner('evil', 'x')).toBe(false)
      // Un ámbito no hace de su cuenta una del runner.
      expect(registry.runsAsRunner('acme', 'two')).toBe(false)
    })
  })
})
