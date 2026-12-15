import { describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { aesGcmSealer, keyIdOf, secretsKey } from './secretSealer.js'

const key = () => randomBytes(32)

describe('aesGcmSealer (T220)', () => {
  it('seals and opens a secret, with a fresh IV each time and the id of its key', () => {
    const current = key()
    const sealer = aesGcmSealer({ current })
    const a = sealer.seal('el-secreto', 'app_runners:42')
    const b = sealer.seal('el-secreto', 'app_runners:42')
    expect(a).not.toBe(b)
    expect(a.startsWith(`v1:${keyIdOf(current)}:`)).toBe(true)
    expect(a).not.toContain('el-secreto')
    expect(sealer.open(a, 'app_runners:42')).toBe('el-secreto')
  })

  it('a value moved to another row, or altered, does not open', () => {
    const sealer = aesGcmSealer({ current: key() })
    const sealed = sealer.seal('el-secreto', 'app_runners:42')
    expect(() => sealer.open(sealed, 'app_runners:77')).toThrow('alterado o de otra fila')
    const parts = sealed.split(':')
    const data = Buffer.from(parts[4] as string, 'base64url')
    data[0] = (data[0] ?? 0) ^ 1
    parts[4] = data.toString('base64url')
    expect(() => sealer.open(parts.join(':'), 'app_runners:42')).toThrow('alterado o de otra fila')
  })

  it('the previous key only opens: what it sealed is stale, and so is a plain value', () => {
    const old = key()
    const sealedWithOld = aesGcmSealer({ current: old }).seal('s', 'a')
    const rotated = aesGcmSealer({ current: key(), previous: old })
    expect(rotated.open(sealedWithOld, 'a')).toBe('s')
    expect(rotated.stale(sealedWithOld)).toBe(true)
    expect(rotated.stale('en-claro')).toBe(true)
    expect(rotated.stale(rotated.seal('s', 'a'))).toBe(false)
  })

  it('a key it does not have, or a plain value, does not open', () => {
    const other = aesGcmSealer({ current: key() }).seal('s', 'a')
    const sealer = aesGcmSealer({ current: key() })
    expect(() => sealer.open(other, 'a')).toThrow('una clave que no está')
    expect(() => sealer.open('en-claro', 'a')).toThrow('no está cifrado')
  })
})

describe('secretsKey', () => {
  it('takes 32 bytes in base64 or base64url, and rejects anything else without echoing it', () => {
    const raw = randomBytes(32)
    expect(secretsKey(raw.toString('base64'), 'K').equals(raw)).toBe(true)
    expect(secretsKey(raw.toString('base64url'), 'K').equals(raw)).toBe(true)
    expect(() => secretsKey('corta-y-secreta', 'IA_FLOW_APP_SECRETS_KEY')).toThrow(
      /^IA_FLOW_APP_SECRETS_KEY: tiene que ser una clave de 32 bytes/,
    )
    try {
      secretsKey('corta-y-secreta', 'K')
    } catch (error) {
      expect((error as Error).message).not.toContain('corta-y-secreta')
    }
  })
})
