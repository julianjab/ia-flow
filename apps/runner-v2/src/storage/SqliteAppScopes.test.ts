import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import type { AppScope } from '../app/AppScope.js'
import { openAppStore, SqliteAppScopes } from './SqliteAppScopes.js'

const repo: AppScope = {
  installationId: 42,
  kind: 'repo',
  id: '1001',
  template: 'desarrollo',
  board: { owner: 'acme', repo: 'demo' },
  repos: ['acme/demo'],
  vars: { reviewers: ['someone'] },
  createdAt: '2026-12-14T10:00:00.000Z',
}
const project: AppScope = {
  ...repo,
  kind: 'project',
  id: '3',
  board: { ownerKind: 'orgs', owner: 'acme', number: 3 },
  repos: ['acme/a', 'acme/b'],
}

describe('SqliteAppScopes', () => {
  it('saves, lists by installation in order, and removes', () => {
    const store = new SqliteAppScopes(new Database(':memory:'))
    store.save(repo)
    store.save(project)
    store.save({ ...repo, installationId: 7 })

    expect(store.list(42)).toEqual([repo, project])
    expect(store.list().map((scope) => scope.installationId)).toEqual([42, 42, 7])
    expect(store.get({ installationId: 42, kind: 'project', id: '3' })).toEqual(project)

    expect(store.remove(repo)).toBe(true)
    expect(store.remove(repo)).toBe(false)
    expect(store.list(42)).toEqual([project])
  })

  it('saving again updates the row in place and keeps when it was created', () => {
    const store = new SqliteAppScopes(new Database(':memory:'))
    store.save(repo)
    store.save(project)
    store.save({ ...repo, vars: { reviewers: ['other'] }, createdAt: '2027-01-01T00:00:00.000Z' })
    expect(store.list(42).map((scope) => scope.kind)).toEqual(['repo', 'project'])
    expect(store.get(repo)).toEqual({ ...repo, vars: { reviewers: ['other'] } })
  })

  it('openAppStore opens the scopes and the definitions on the same base', () => {
    const app = openAppStore(':memory:')
    try {
      app.scopes.save(repo)
      expect(app.scopes.list()).toEqual([repo])
      expect(app.definitions.sources()).toEqual([])
    } finally {
      app.close()
    }
  })
})
