import { afterEach, describe, expect, it } from 'vitest'
import {
  authorizeUrl,
  checkCallback,
  newState,
  readToken,
  safeBack,
  savePending,
  saveToken,
  takePending,
} from '../session'

afterEach(() => {
  sessionStorage.clear()
  localStorage.clear()
})

describe('el login de la App', () => {
  it('el state son 16 bytes al azar en hex', () => {
    expect(newState((bytes) => bytes.fill(171))).toBe('ab'.repeat(16))
    expect(newState()).toMatch(/^[0-9a-f]{32}$/)
    expect(newState()).not.toBe(newState())
  })

  it('la URL de GitHub lleva el client id, el state y el callback', () => {
    const url = new URL(authorizeUrl('Iv1.abc', 's1', 'https://web.example/configurar/entrar'))
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'Iv1.abc',
      state: 's1',
      redirect_uri: 'https://web.example/configurar/entrar',
    })
  })

  it('sólo vuelve a una ruta propia', () => {
    expect(safeBack('/configurar/42')).toBe('/configurar/42')
    expect(safeBack('//evil.example/x')).toBe('/configurar')
    expect(safeBack('https://evil.example')).toBe('/configurar')
    expect(safeBack(undefined)).toBe('/configurar')
  })

  it('canjea sólo con el state que salió de esta pestaña', () => {
    const pending = { state: 's1', back: '/configurar/42' }
    expect(checkCallback({ code: 'c', state: 's1' }, pending)).toEqual({
      ok: true,
      code: 'c',
      back: '/configurar/42',
    })
    expect(checkCallback({ code: 'c', state: 'otro' }, pending)).toEqual({
      ok: false,
      reason: 'state',
    })
    expect(checkCallback({ code: 'c', state: 's1' }, null)).toEqual({ ok: false, reason: 'state' })
    expect(checkCallback({ state: 's1' }, pending)).toEqual({ ok: false, reason: 'code' })
    expect(checkCallback({ error: 'access_denied', state: 's1' }, pending)).toEqual({
      ok: false,
      reason: 'denied',
    })
  })

  it('el login pendiente se lee una sola vez', () => {
    savePending({ state: 's1', back: '/configurar' })
    expect(takePending()).toEqual({ state: 's1', back: '/configurar' })
    expect(takePending()).toBeNull()
    sessionStorage.setItem('ia-flow:app-login', '{roto')
    expect(takePending()).toBeNull()
  })

  it('guarda un token por runner', () => {
    saveToken('https://a.example', 't-a')
    saveToken('https://b.example', 't-b')
    expect(readToken('https://a.example')).toBe('t-a')
    saveToken('https://a.example', null)
    expect(readToken('https://a.example')).toBeNull()
    expect(readToken('https://b.example')).toBe('t-b')
  })
})
