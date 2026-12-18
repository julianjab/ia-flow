import { describe, expect, it } from 'bun:test'
import { type ProposalBinding, ProposalSigner, payloadHash } from './proposalSigner.js'

const ID = 'a'.repeat(32)
const binding = (over: Partial<ProposalBinding> = {}): ProposalBinding => ({
  id: ID,
  choice: 'confirm',
  channel: 'C1',
  requester: 'U1',
  payloadHash: payloadHash({ kind: 'move', ref: 'acme/api#7', status: 'Build' }),
  expiresAt: 1_000_000,
  ...over,
})

const signer = new ProposalSigner(Buffer.alloc(32, 7))

describe('ProposalSigner', () => {
  it('signs <id>.<choice>.<mac> and verifies it against the same row data', () => {
    const value = signer.sign(binding())
    const parsed = ProposalSigner.parse(value)
    expect(parsed).toMatchObject({ id: ID, choice: 'confirm' })
    expect(signer.verify(binding(), parsed?.mac ?? '')).toBe(true)
  })

  it('does not verify when anything bound changed: choice, channel, requester, payload, expiry', () => {
    const mac = ProposalSigner.parse(signer.sign(binding()))?.mac ?? ''
    expect(signer.verify(binding({ choice: 'cancel' }), mac)).toBe(false)
    expect(signer.verify(binding({ channel: 'C2' }), mac)).toBe(false)
    expect(signer.verify(binding({ requester: 'U2' }), mac)).toBe(false)
    expect(signer.verify(binding({ payloadHash: payloadHash({ x: 1 }) }), mac)).toBe(false)
    expect(signer.verify(binding({ expiresAt: 2_000_000 }), mac)).toBe(false)
    expect(signer.verify(binding({ id: 'b'.repeat(32) }), mac)).toBe(false)
  })

  it('does not verify with another key, and names keys without revealing them', () => {
    const other = new ProposalSigner(Buffer.alloc(32, 8))
    const mac = ProposalSigner.parse(signer.sign(binding()))?.mac ?? ''
    expect(other.verify(binding(), mac)).toBe(false)
    expect(other.keyId).not.toBe(signer.keyId)
    expect(signer.keyId).toMatch(/^[0-9a-f]{8}$/)
  })

  it('accepts only the canonical mac, not a variant that decodes to the same bytes', () => {
    const mac = ProposalSigner.parse(signer.sign(binding()))?.mac ?? ''
    expect(signer.verify(binding(), mac)).toBe(true)
    expect(signer.verify(binding(), `${mac}=`)).toBe(false)
    expect(signer.verify(binding(), `${mac}==`)).toBe(false)
    const asBase64 = Buffer.from(mac, 'base64url').toString('base64')
    if (asBase64 !== mac) expect(signer.verify(binding(), asBase64)).toBe(false)
  })

  it('rejects values without the shape, and garbage macs', () => {
    expect(ProposalSigner.parse('confirm')).toBeUndefined()
    expect(ProposalSigner.parse(`${ID}.confirm`)).toBeUndefined()
    expect(ProposalSigner.parse(`xyz.confirm.mac`)).toBeUndefined()
    expect(ProposalSigner.parse(`${ID}.con.firm.mac`)).toBeUndefined()
    expect(ProposalSigner.parse(`${ID}.confirm.`)).toBeUndefined()
    expect(signer.verify(binding(), 'AAAA')).toBe(false)
  })

  it('refuses short keys and ids or choices that would break the format', () => {
    expect(() => new ProposalSigner(Buffer.alloc(16))).toThrow(/32 bytes/)
    expect(() => signer.sign(binding({ id: 'nope' }))).toThrow(/id/)
    expect(() => signer.sign(binding({ choice: 'a.b' }))).toThrow(/opción/)
  })
})

describe('payloadHash', () => {
  it('is the same whatever the key order, and differs when a value changes', () => {
    expect(payloadHash({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(
      payloadHash({ b: [1, { d: 3, c: 2 }], a: 1 }),
    )
    expect(payloadHash({ a: 1 })).not.toBe(payloadHash({ a: 2 }))
    expect(payloadHash({ a: 1, b: undefined })).toBe(payloadHash({ a: 1 }))
  })
})
