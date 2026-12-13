// T82: la página de config habla con el runner del build o con el que se eligió en este navegador.

import axios from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isDefaultRunner,
  normalizeRunnerUrl,
  runnerUrl,
  setRunnerUrl,
  takeRunnerFromQuery,
} from '@/features/app-session/runner'

const SESSION = 'ia-flow:app:session'

describe('el runner de la página de config', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubEnv('VITE_APP_API', 'https://api.default.dev/')
    axios.defaults.baseURL = undefined
  })
  afterEach(() => vi.unstubAllEnvs())

  it('por omisión, el del build, sin la barra final', () => {
    expect(runnerUrl()).toBe('https://api.default.dev')
    expect(isDefaultRunner()).toBe(true)
  })

  it('acepta sólo una URL http(s) sin query', () => {
    expect(normalizeRunnerUrl(' https://runner.acme.dev/ ')).toBe('https://runner.acme.dev')
    expect(normalizeRunnerUrl('http://localhost:3091')).toBe('http://localhost:3091')
    expect(normalizeRunnerUrl('runner.acme.dev')).toBeNull()
    expect(normalizeRunnerUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeRunnerUrl('https://runner.acme.dev/?x=1')).toBeNull()
  })

  it('elegir otro lo guarda, apunta las llamadas y cierra la sesión', () => {
    localStorage.setItem(SESSION, JSON.stringify({ token: 't', login: 'ana' }))
    expect(setRunnerUrl('https://runner.acme.dev')).toBe(true)
    expect(runnerUrl()).toBe('https://runner.acme.dev')
    expect(isDefaultRunner()).toBe(false)
    expect(axios.defaults.baseURL).toBe('https://runner.acme.dev')
    expect(localStorage.getItem(SESSION)).toBeNull()
  })

  it('el mismo no cierra la sesión; volver al de siempre no deja nada guardado', () => {
    localStorage.setItem(SESSION, JSON.stringify({ token: 't', login: 'ana' }))
    expect(setRunnerUrl(runnerUrl())).toBe(false)
    expect(localStorage.getItem(SESSION)).not.toBeNull()
    setRunnerUrl('https://runner.acme.dev')
    setRunnerUrl(null)
    expect(runnerUrl()).toBe('https://api.default.dev')
    expect(localStorage.getItem('ia-flow:app:runner')).toBeNull()
  })

  it('?runner= lo elige y lo saca de la dirección; uno inválido se ignora', () => {
    history.replaceState(null, '', '/o/1/eventos?runner=https%3A%2F%2Frunner.acme.dev&x=1')
    takeRunnerFromQuery()
    expect(runnerUrl()).toBe('https://runner.acme.dev')
    expect(window.location.search).toBe('?x=1')

    history.replaceState(null, '', '/?runner=nope')
    takeRunnerFromQuery()
    expect(runnerUrl()).toBe('https://runner.acme.dev')
    expect(window.location.search).toBe('')
  })
})
