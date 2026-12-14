import { describe, expect, it } from 'vitest'
import { parseCodeOwners, patternToRegExp, rankOwners, ruleFor, sharesOf } from '../codeOwners.js'

const matches = (pattern: string, path: string) => patternToRegExp(pattern).test(path)

describe('patternToRegExp', () => {
  it('matches a pattern without slash at any level', () => {
    expect(matches('*.ts', 'src/a/b.ts')).toBe(true)
    expect(matches('*.ts', 'b.ts')).toBe(true)
    expect(matches('*.ts', 'b.tsx')).toBe(false)
    expect(matches('docs', 'web/docs/intro.md')).toBe(true)
  })

  it('anchors a pattern with a leading or middle slash to the root', () => {
    expect(matches('/build/logs/', 'build/logs/a.log')).toBe(true)
    expect(matches('/build/logs/', 'src/build/logs/a.log')).toBe(false)
    expect(matches('apps/web', 'apps/web/src/main.ts')).toBe(true)
    expect(matches('apps/web', 'x/apps/web/src/main.ts')).toBe(false)
  })

  it('covers only the first level with dir/*', () => {
    expect(matches('docs/*', 'docs/getting-started.md')).toBe(true)
    expect(matches('docs/*', 'docs/build-app/troubleshooting.md')).toBe(false)
  })

  it('crosses folders with **', () => {
    expect(matches('**/logs', 'deploy/a/logs/x.log')).toBe(true)
    expect(matches('apps/**/test', 'apps/web/src/test/a.ts')).toBe(true)
    expect(matches('apps/**/test', 'apps/test/a.ts')).toBe(true)
  })

  it('escapes regex characters in the pattern', () => {
    expect(matches('a.b', 'axb')).toBe(false)
    expect(matches('(x)', '(x)')).toBe(true)
  })
})

describe('parseCodeOwners', () => {
  const rules = parseCodeOwners(`
# dueños por defecto
*                 @acme/core
apps/web/         @ana @acme/frontend dev@acme.test   # el email no se asigna
apps/web/legacy/
*.sql             @beto
`)

  it('keeps users and teams, drops emails and comments', () => {
    expect(rules.map((r) => r.pattern)).toEqual(['*', 'apps/web/', 'apps/web/legacy/', '*.sql'])
    expect(rules[1]?.owners).toEqual([
      { login: 'ana', kind: 'user' },
      { login: 'acme/frontend', kind: 'team' },
    ])
  })

  it('lets the last matching rule win, including one without owners', () => {
    expect(ruleFor(rules, 'apps/web/src/App.vue')?.pattern).toBe('apps/web/')
    expect(ruleFor(rules, 'apps/web/legacy/old.js')?.owners).toEqual([])
    expect(ruleFor(rules, 'apps/web/db/seed.sql')?.pattern).toBe('*.sql')
    expect(ruleFor(rules, 'README.md')?.pattern).toBe('*')
  })
})

describe('sharesOf', () => {
  it('turns weights into shares per login, without bots', () => {
    expect(
      sharesOf([
        { login: 'ana', weight: 30 },
        { login: 'beto', weight: 10 },
        { login: 'ana', weight: 10 },
        { login: 'renovate[bot]', weight: 100 },
        { login: 'ci', weight: 5, type: 'Bot' },
      ]),
    ).toEqual({ ana: 0.8, beto: 0.2 })
  })

  it('is empty when there is nothing but bots', () => {
    expect(sharesOf([{ login: 'dependabot[bot]', weight: 3 }])).toEqual({})
  })
})

describe('rankOwners', () => {
  const rules = parseCodeOwners('apps/web/ @ana @acme/frontend\napps/api/ @beto\n')

  it('puts CODEOWNERS first by covered paths, breaks ties by authorship, then adds authors', () => {
    const owners = rankOwners(
      rules,
      ['apps/web/a.ts', 'apps/web/b.ts', 'apps/api/c.ts'],
      [
        { path: 'apps/web/a.ts', source: 'blame', shares: { carla: 0.75, ana: 0.25 } },
        { path: 'apps/api/c.ts', source: 'commits', shares: { beto: 1 } },
      ],
      10,
    )
    expect(owners.map((o) => [o.login, o.kind])).toEqual([
      ['ana', 'user'],
      ['acme/frontend', 'team'],
      ['beto', 'user'],
      ['carla', 'user'],
    ])
    expect(owners[0]?.why).toEqual([
      'CODEOWNERS (apps/web/): 2 de 3 rutas',
      'blame: 25% de apps/web/a.ts',
    ])
    expect(owners[3]?.why).toEqual(['blame: 75% de apps/web/a.ts'])
  })

  it('merges logins case-insensitively and honors the limit', () => {
    const owners = rankOwners(
      rules,
      ['apps/api/x.ts'],
      [{ path: 'apps/api/x.ts', source: 'commits', shares: { Beto: 0.5, dani: 0.5 } }],
      1,
    )
    expect(owners).toHaveLength(1)
    expect(owners[0]?.login).toBe('beto')
    expect(owners[0]?.why).toEqual([
      'CODEOWNERS (apps/api/): 1 de 1 rutas',
      'commits recientes: 50% de apps/api/x.ts',
    ])
  })

  it('works without a CODEOWNERS file', () => {
    const owners = rankOwners(
      [],
      ['src/a.ts'],
      [{ path: 'src/a.ts', source: 'blame', shares: { ana: 1 } }],
      5,
    )
    expect(owners).toEqual([{ login: 'ana', kind: 'user', why: ['blame: 100% de src/a.ts'] }])
  })
})
