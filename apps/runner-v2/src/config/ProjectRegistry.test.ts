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
})
