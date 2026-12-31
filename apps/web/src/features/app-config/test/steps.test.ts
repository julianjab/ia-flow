import { describe, expect, it } from 'vitest'
import { chainOf, freshPauseId, kindOf, newStep, outcomeKey, routeOf } from '../model/steps'

describe('los pasos de Haz', () => {
  it('reconoce el tipo de un paso por su clave', () => {
    expect(kindOf({ agent: 'reviewer' })).toBe('agent')
    expect(kindOf({ action: 'comment' })).toBe('action')
    expect(kindOf({ parallel: [], until: { all: ['done'] } })).toBe('parallel')
    expect(kindOf({ http: 'x' })).toBe('other')
  })

  it('una espera nueva lleva un id que no está en el flujo', () => {
    expect(freshPauseId([])).toBe('espera')
    const steps = [{ pause: 'espera' }, { agent: 'a', choose: [{ pause: 'espera-2' }] }]
    expect(freshPauseId(steps)).toBe('espera-3')
    expect(newStep('pause', 'espera')).toEqual({ pause: 'espera', timeout: { after: '60m' } })
  })

  it('la cadena de una salida, de ida y vuelta', () => {
    expect(chainOf(undefined)).toEqual([])
    expect(chainOf('end')).toEqual([])
    expect(chainOf({ action: 'a' })).toEqual([{ action: 'a' }])
    expect(chainOf([{ action: 'a' }, 'end'])).toEqual([{ action: 'a' }])
    expect(routeOf([])).toBe('end')
    expect(routeOf([{ action: 'a' }])).toEqual({ action: 'a' })
    expect(routeOf([{ action: 'a' }, { emit: 'b' }])).toEqual([{ action: 'a' }, { emit: 'b' }])
  })

  it('la clave de outcomes: la que ya está, o con el agente si hay más de uno', () => {
    expect(outcomeKey(undefined, 1, 'reviewer', 'approved')).toBe('approved')
    expect(outcomeKey(undefined, 2, 'reviewer', 'approved')).toBe('reviewer.approved')
    expect(outcomeKey({ 'reviewer.approved': 'end' }, 1, 'reviewer', 'approved')).toBe(
      'reviewer.approved',
    )
    expect(outcomeKey({ approved: 'end' }, 2, 'reviewer', 'approved')).toBe('approved')
  })
})
