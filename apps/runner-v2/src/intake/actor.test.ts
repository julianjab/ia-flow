import { describe, expect, it } from 'bun:test'
import { githubActor, withActor } from './actor.js'

describe('actor', () => {
  it('un webhook de GitHub lleva su sender.login como actor', () => {
    const payload = { action: 'created', sender: { login: 'julianjab' } }
    expect(githubActor(payload)).toEqual({ ...payload, actor: 'julianjab' })
  })

  it('sin sender, el payload queda igual', () => {
    const payload = { action: 'created' }
    expect(githubActor(payload)).toBe(payload)
  })

  it('no pisa un actor que ya venía', () => {
    const payload = { actor: 'otro', sender: { login: 'julianjab' } }
    expect(githubActor(payload)).toBe(payload)
  })

  it('un actor vacío no cuenta', () => {
    expect(withActor({ a: 1 }, '')).toEqual({ a: 1 })
  })
})
