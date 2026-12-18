import { describe, expect, it } from 'bun:test'
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadSlackProposalKey, SLACK_ACTION_KEY_ENV, SLACK_ACTION_KEY_FILE } from './proposalKey.js'

const home = () => mkdtempSync(join(tmpdir(), 'runner-v2-slack-key-'))

describe('loadSlackProposalKey', () => {
  it('takes the key from the environment, and writes nothing', () => {
    const dir = home()
    const raw = Buffer.alloc(32, 3).toString('base64')
    expect(loadSlackProposalKey({ [SLACK_ACTION_KEY_ENV]: raw }, dir)).toEqual(Buffer.alloc(32, 3))
    expect(() => statSync(join(dir, SLACK_ACTION_KEY_FILE))).toThrow()
  })

  it('rejects a bad environment key without echoing it', () => {
    const secret = 'c2hvcnQtYnV0LXNlY3JldA=='
    let message = ''
    try {
      loadSlackProposalKey({ [SLACK_ACTION_KEY_ENV]: secret }, home())
    } catch (err) {
      message = String(err)
    }
    expect(message).toContain('32 bytes')
    expect(message).not.toContain(secret)
  })

  it('generates one in home, only readable by the owner, and reuses it', () => {
    const dir = home()
    const first = loadSlackProposalKey({}, dir)
    const path = join(dir, SLACK_ACTION_KEY_FILE)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(first).toHaveLength(32)
    expect(loadSlackProposalKey({}, dir)).toEqual(first)
    expect(readFileSync(path, 'utf8')).not.toContain('\n')
  })

  it('tightens a key file others could read', () => {
    const dir = home()
    const path = join(dir, SLACK_ACTION_KEY_FILE)
    writeFileSync(path, Buffer.alloc(32, 9).toString('base64'))
    chmodSync(path, 0o644)
    expect(loadSlackProposalKey({}, dir)).toEqual(Buffer.alloc(32, 9))
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })
})
