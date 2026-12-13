import { describe, expect, it } from 'vitest'
import { toolRoundsNotice } from '../limits.js'

const exits = ['submit_done', 'submit_blocked']
const noticedRounds = (max: number, withExits = exits) =>
  Array.from({ length: max + 1 }, (_, used) => used).filter(
    (used) => toolRoundsNotice({ used, max, exits: withExits }) !== undefined,
  )

describe('toolRoundsNotice', () => {
  it('avisa sólo al 75 %, al 90 % y en la última vuelta', () => {
    expect(noticedRounds(400)).toEqual([300, 360, 400])
    for (const used of [1, 299, 301, 359, 361, 399]) {
      expect(toolRoundsNotice({ used, max: 400, exits })).toBeUndefined()
    }
  })

  it('con topes chicos, los umbrales que coinciden dan un solo aviso: el más alto', () => {
    expect(noticedRounds(8)).toEqual([6, 8])
    expect(noticedRounds(4)).toEqual([3, 4])
    expect(noticedRounds(2)).toEqual([2])
    expect(noticedRounds(1)).toEqual([1])
    expect(toolRoundsNotice({ used: 1, max: 1, exits })).toContain('última vuelta')
    expect(toolRoundsNotice({ used: 2, max: 2, exits })).toContain('última vuelta')
  })

  it('no se corre por el redondeo de punto flotante', () => {
    // 0.9 * 70 = 63.00000000000001: el techo daría 64.
    expect(noticedRounds(70)).toEqual([53, 63, 70])
  })

  it('dice la vuelta, el tope, cuántas quedan y con qué cerrar', () => {
    const at75 = toolRoundsNotice({ used: 300, max: 400, exits })
    expect(at75).toMatch(/^\[ia-flow: vuelta 300\/400 de tools, te quedan 100\]/)
    expect(at75).toContain('`submit_done`, `submit_blocked` o `fail_turn`')
    expect(at75).toContain('pusheado/guardado')

    expect(toolRoundsNotice({ used: 360, max: 400, exits })).toContain('te quedan 40')

    const last = toolRoundsNotice({ used: 400, max: 400, exits })
    expect(last).toMatch(/^\[ia-flow: vuelta 400\/400 de tools, te quedan 0\]/)
    expect(last).toContain('tu próxima respuesta tiene que cerrar el turno con `submit_done`')
    expect(last).toContain('cualquier otra tool corta la corrida con error')
  })

  it('un agente sin tools terminales cierra respondiendo con lo que tenga', () => {
    const at75 = toolRoundsNotice({ used: 6, max: 8, exits: [] })
    const last = toolRoundsNotice({ used: 8, max: 8, exits: [] })
    for (const text of [at75, last]) {
      expect(text).toContain('respondé con lo que tengas')
      expect(text).not.toContain('fail_turn')
    }
    expect(last).toMatch(/^\[ia-flow: vuelta 8\/8 de tools, te quedan 0\]/)
  })

  it('fuera del rango no avisa', () => {
    expect(toolRoundsNotice({ used: 0, max: 8, exits })).toBeUndefined()
    expect(toolRoundsNotice({ used: 9, max: 8, exits })).toBeUndefined()
  })
})
