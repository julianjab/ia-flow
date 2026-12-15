import { describe, expect, it } from 'vitest'
import { lineDiff, plainChanges } from '../model/plain'

const base = {
  id: 'review',
  name: 'Al llegar: revisar',
  on: ['task.column'],
  when: [{ field: 'column', op: 'eq', value: 'Review' }],
  do: [{ agent: 'reviewer' }],
}

describe('los cambios en llano', () => {
  it('una regla nueva es un solo cambio', () => {
    expect(plainChanges(null, { ...base })).toEqual([
      { sign: '+', text: 'Regla nueva «Al llegar: revisar»' },
    ])
  })

  it('sin cambios, nada', () => {
    expect(plainChanges(base, { ...base })).toEqual([])
  })

  it('nombra lo que cambió: avisos, condiciones, pasos, salidas, topes y activación', () => {
    const after = {
      ...base,
      name: 'Revisar',
      on: ['pr.opened'],
      when: [],
      whenText: '¿Pide diseño?',
      do: [{ agent: 'reviewer', brief: 'mira el CI' }, { action: 'comment' }],
      outcomes: { approved: 'end' },
      maxRuns: { max: 3 },
      enabled: false,
    }
    expect(plainChanges(base, after)).toEqual([
      { sign: '~', text: 'Nombre: «Revisar»' },
      { sign: '+', text: 'Aviso pr.opened' },
      { sign: '-', text: 'Aviso task.column' },
      { sign: '~', text: 'Sólo si' },
      { sign: '+', text: 'IA decide' },
      { sign: '~', text: 'Haz: paso 1 · Agente «reviewer»' },
      { sign: '+', text: 'Haz: paso 2 · Acción «comment»' },
      { sign: '~', text: 'Salidas → pasos' },
      { sign: '~', text: 'Topes' },
      { sign: '~', text: 'Queda sin activar' },
    ])
  })

  it('quitar un paso y la IA', () => {
    const before = { ...base, whenText: 'x', do: [{ agent: 'a' }, { emit: 'b' }] }
    expect(plainChanges(before, { ...base, do: [{ agent: 'a' }] })).toEqual([
      { sign: '-', text: 'IA decide' },
      { sign: '-', text: 'Haz: paso 2 · Avisar «b»' },
    ])
  })
})

describe('el diff por líneas', () => {
  it('marca lo que entra y lo que sale, y deja lo demás', () => {
    expect(lineDiff('a\nb\nc', 'a\nx\nc')).toEqual([
      { sign: ' ', text: 'a' },
      { sign: '+', text: 'x' },
      { sign: '-', text: 'b' },
      { sign: ' ', text: 'c' },
    ])
  })

  it('desde nada, todo entra', () => {
    expect(lineDiff('', 'a\nb')).toEqual([
      { sign: '+', text: 'a' },
      { sign: '+', text: 'b' },
    ])
  })
})
