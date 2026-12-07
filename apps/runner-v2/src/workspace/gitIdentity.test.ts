import { describe, expect, it } from 'bun:test'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gitIdentityFromEnv } from './gitIdentity.js'

const KEY = '/secrets/git-signing/id_ed25519'
const present = (path: string) => path === KEY
const signed = {
  IA_FLOW_GIT_AUTHOR_NAME: 'ai-agents-lahaus',
  IA_FLOW_GIT_AUTHOR_EMAIL: 'ai-agents@lahaus.com',
  IA_FLOW_GIT_SIGNING_KEY: KEY,
}

describe('gitIdentityFromEnv', () => {
  it('sin variables: nada que pasarle al workspace, y lo dice', () => {
    const git = gitIdentityFromEnv({}, present)
    expect(git.identity).toEqual({})
    expect(git.warn).toBe(false)
    expect(git.summary).toContain('identidad por defecto')
    expect(git.summary).toContain('IA_FLOW_GIT_SIGNING_KEY')
  })

  it('vacías o con espacios cuentan como ausentes', () => {
    const git = gitIdentityFromEnv(
      { IA_FLOW_GIT_AUTHOR_NAME: ' ', IA_FLOW_GIT_AUTHOR_EMAIL: '', IA_FLOW_GIT_SIGNING_KEY: '  ' },
      present,
    )
    expect(git.identity).toEqual({})
  })

  it('con identidad y llave presente: firma SSH, sin warn', () => {
    const git = gitIdentityFromEnv(signed, present)
    expect(git.identity).toEqual({
      gitAuthorName: 'ai-agents-lahaus',
      gitAuthorEmail: 'ai-agents@lahaus.com',
      gitSigningKeyPath: KEY,
    })
    expect(git.warn).toBe(false)
    expect(git.summary).toBe(
      `git: commits como ai-agents-lahaus <ai-agents@lahaus.com>, firmados con la llave SSH ${KEY}`,
    )
  })

  it('sólo identidad (el pod con GPG global): la pasa, sin llave', () => {
    const git = gitIdentityFromEnv(
      {
        IA_FLOW_GIT_AUTHOR_NAME: 'ai-agents-lahaus',
        IA_FLOW_GIT_AUTHOR_EMAIL: 'ai-agents@lahaus.com',
      },
      present,
    )
    expect(git.identity).toEqual({
      gitAuthorName: 'ai-agents-lahaus',
      gitAuthorEmail: 'ai-agents@lahaus.com',
    })
    expect(git.warn).toBe(false)
    expect(git.summary).toContain('config global de git')
  })

  it('la llave que no está en disco: warn (el workspace degrada a sin firma)', () => {
    const git = gitIdentityFromEnv(signed, () => false)
    expect(git.identity.gitSigningKeyPath).toBe(KEY)
    expect(git.warn).toBe(true)
    expect(git.summary).toContain('SIN FIRMA')
  })

  it('llave sin email: warn, GitHub no la verifica', () => {
    const git = gitIdentityFromEnv({ IA_FLOW_GIT_SIGNING_KEY: KEY }, present)
    expect(git.warn).toBe(true)
    expect(git.summary).toContain('IA_FLOW_GIT_AUTHOR_EMAIL')
  })

  it('expande ~ en el path de la llave', () => {
    const key = join(homedir(), '.ssh', 'signing')
    const git = gitIdentityFromEnv(
      { IA_FLOW_GIT_AUTHOR_EMAIL: 'a@b.c', IA_FLOW_GIT_SIGNING_KEY: '~/.ssh/signing' },
      (path) => path === key,
    )
    expect(git.identity.gitSigningKeyPath).toBe(key)
    expect(git.warn).toBe(false)
  })
})
