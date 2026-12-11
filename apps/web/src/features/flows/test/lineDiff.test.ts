import { describe, expect, it } from 'vitest'
import { diffLines, hunks } from '../lineDiff'

describe('diffLines', () => {
  it('marks what leaves before what enters, like a PR', () => {
    expect(diffLines('a\nb\nc\n', 'a\nB\nc\n')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'B' },
      { kind: 'same', text: 'c' },
    ])
  })

  it('a new file is all added and a removed one all deleted', () => {
    expect(diffLines(undefined, 'x\ny\n').map((line) => line.kind)).toEqual(['add', 'add'])
    expect(diffLines('x\n', undefined).map((line) => line.kind)).toEqual(['del'])
  })
})

describe('hunks', () => {
  it('keeps only the stretches that change, with their context', () => {
    const before = Array.from({ length: 20 }, (_, n) => `l${n}`).join('\n')
    const after = before.replace('l2', 'L2').replace('l17', 'L17')
    const parts = hunks(before, after, 1)
    expect(parts).toHaveLength(2)
    expect(parts[0]?.map((line) => line.text)).toEqual(['l1', 'l2', 'L2', 'l3'])
    expect(parts[1]?.map((line) => line.text)).toEqual(['l16', 'l17', 'L17', 'l18'])
  })

  it('nothing changed, nothing to show', () => {
    expect(hunks('a\n', 'a\n')).toEqual([])
  })
})
