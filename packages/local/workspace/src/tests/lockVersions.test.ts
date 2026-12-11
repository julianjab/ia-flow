import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { expectedVersions, parseYarnLock, staleDependencies } from '../lockVersions.js'

function repo(manifest: object, lockfile: string, lock: string) {
  const dir = mkdtempSync(join(tmpdir(), 'ws-lock-'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
  writeFileSync(join(dir, lockfile), lock)
  return dir
}

function install(nodeModules: string, name: string, version: string) {
  mkdirSync(join(nodeModules, name), { recursive: true })
  writeFileSync(join(nodeModules, name, 'package.json'), JSON.stringify({ name, version }))
}

describe('parseYarnLock', () => {
  it('lee v1: varios especificadores por entrada, con y sin comillas', () => {
    const lock = [
      '# yarn lockfile v1',
      '',
      '"@scope/a@^1.0.0", "@scope/a@~1.2.0":',
      '  version "1.2.3"',
      '  dependencies:',
      '    b "^2.0.0"',
      '',
      'b@^2.0.0:',
      '  version "2.1.0"',
    ].join('\n')
    expect(Object.fromEntries(parseYarnLock(lock))).toEqual({
      '@scope/a@^1.0.0': '1.2.3',
      '@scope/a@~1.2.0': '1.2.3',
      'b@^2.0.0': '2.1.0',
    })
  })

  it('lee berry (`version: x`, especificadores con protocolo)', () => {
    const lock = ['__metadata:', '  version: 8', '', '"a@npm:^1.0.0":', '  version: 1.4.0'].join(
      '\n',
    )
    expect(parseYarnLock(lock).get('a@npm:^1.0.0')).toBe('1.4.0')
  })
})

describe('expectedVersions', () => {
  it('resuelve las dependencias directas con el yarn.lock, sin las locales ni las opcionales', () => {
    const dir = repo(
      {
        dependencies: { a: '^1.0.0', local: 'file:../x' },
        devDependencies: { b: '2.0.0' },
        optionalDependencies: { c: '^3' },
      },
      'yarn.lock',
      'a@^1.0.0:\n  version "1.5.0"\n\nb@2.0.0:\n  version "2.0.0"\n\nc@^3:\n  version "3.0.0"\n',
    )
    expect(Object.fromEntries(expectedVersions(dir, 'yarn.lock'))).toEqual({
      a: '1.5.0',
      b: '2.0.0',
    })
  })

  it('con berry agrega el protocolo npm: al rango', () => {
    const dir = repo(
      { dependencies: { a: '^1.0.0' } },
      'yarn.lock',
      '"a@npm:^1.0.0":\n  version: 1.4.0\n',
    )
    expect(expectedVersions(dir, 'yarn.lock').get('a')).toBe('1.4.0')
  })

  it('con package-lock.json lee packages/node_modules/<nombre>', () => {
    const dir = repo(
      { dependencies: { a: '^1.0.0' } },
      'package-lock.json',
      JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/a': { version: '1.0.7' } } }),
    )
    expect(expectedVersions(dir, 'package-lock.json').get('a')).toBe('1.0.7')
  })

  it('sin un lockfile que sepa leer, no exige nada', () => {
    const dir = repo({ dependencies: { a: '^1' } }, 'pnpm-lock.yaml', 'lockfileVersion: 9')
    expect(expectedVersions(dir, 'pnpm-lock.yaml').size).toBe(0)
  })
})

describe('staleDependencies', () => {
  it('marca la versión distinta y la que falta', () => {
    const nm = join(mkdtempSync(join(tmpdir(), 'ws-nm-')), 'node_modules')
    install(nm, 'a', '1.0.0')
    install(nm, 'ok', '2.0.0')
    const expected = new Map([
      ['a', '1.1.0'],
      ['ok', '2.0.0'],
      ['gone', '3.0.0'],
    ])
    expect(staleDependencies(nm, expected)).toEqual([
      { name: 'a', expected: '1.1.0', installed: '1.0.0' },
      { name: 'gone', expected: '3.0.0', installed: undefined },
    ])
  })
})
