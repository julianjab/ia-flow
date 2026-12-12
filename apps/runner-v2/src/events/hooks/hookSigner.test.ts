import { describe, expect, it } from 'bun:test'
import { hookSigner } from './hookSigner.js'
import { verifyHook } from './signature.js'

describe('hookSigner', () => {
  const secrets: Record<string, string> = { 'acme-eco': 's3cr3t' }
  const signer = hookSigner(
    () => ({ secretOf: (name) => secrets[name] }),
    () => 1_000,
  )

  it('firma como la verifica /hooks: el mismo secreto, timestamp y body', () => {
    const headers = signer('acme-eco')?.('{"a":1}')
    expect(headers?.['x-ia-flow-timestamp']).toBe('1000')
    expect(
      verifyHook(
        's3cr3t',
        headers?.['x-ia-flow-timestamp'],
        headers?.['x-ia-flow-signature'],
        new TextEncoder().encode('{"a":1}'),
        1_000,
      ),
    ).toBe(true)
  })

  it('sólo firma con las fuentes del runner, y nunca devuelve el secreto', () => {
    expect(signer('otra')).toBeUndefined()
    const headers = signer('acme-eco')?.('x') ?? {}
    expect(Object.values(headers).join(' ')).not.toContain('s3cr3t')
  })

  it('una fuente que se borra después de cargar falla al firmar', () => {
    const local: Record<string, string> = { tmp: 'x' }
    const sign = hookSigner(() => ({ secretOf: (name) => local[name] }))('tmp')
    delete local.tmp
    expect(() => sign?.('b')).toThrow(/la fuente "tmp" ya no existe/)
  })
})
