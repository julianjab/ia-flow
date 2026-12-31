import { describe, expect, it } from 'vitest'
import { AnthropicProvider } from '../AnthropicProvider.js'
import { estimateTokens, keepConversation } from '../memory.js'
import type { AnthropicMessage } from '../runConfig.js'

const LIMITS = { maxTokens: 40_000, maxToolResultChars: 2_000 }

type TextMessage = { role: string; content: string }

describe('keepConversation', () => {
  it('turns tool calls and results into text, and drops thinking', () => {
    const kept = keepConversation(
      [
        { role: 'user', content: 'buscá el issue 12' },
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'mmm', signature: 'sig' },
            { type: 'text', text: 'Lo busco.' },
            { type: 'tool_use', id: 't1', name: 'issue_read', input: { number: 12 } },
          ],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Título: acme' }],
        },
        { role: 'assistant', content: [{ type: 'text', text: 'Es «acme».' }] },
      ],
      LIMITS,
    )

    expect(kept).toEqual({
      turns: 4,
      conversation: [
        { role: 'user', content: 'buscá el issue 12' },
        {
          role: 'assistant',
          content: 'Lo busco.\n\n[Llamaste a la tool `issue_read` con {"number":12}]',
        },
        { role: 'user', content: '[Resultado de `issue_read`]\nTítulo: acme' },
        { role: 'assistant', content: 'Es «acme».' },
      ],
    })
  })

  it('MCP calls of the connector become text too: the history survives a missing server', () => {
    const kept = keepConversation(
      [
        { role: 'user', content: 'leé el README' },
        {
          role: 'assistant',
          content: [
            { type: 'mcp_tool_use', id: 'm1', name: 'get_file', server_name: 'github', input: {} },
            {
              type: 'mcp_tool_result',
              tool_use_id: 'm1',
              content: [{ type: 'text', text: '# acme' }],
            },
            { type: 'text', text: 'Dice acme.' },
          ],
        },
      ],
      LIMITS,
    )
    expect(kept?.conversation).toEqual([
      { role: 'user', content: 'leé el README' },
      {
        role: 'assistant',
        content:
          '[Llamaste a la tool `get_file` (MCP github) con {}]\n\n[Resultado de `get_file`]\n# acme\n\nDice acme.',
      },
    ])
  })

  it('clips each tool result to maxToolResultChars', () => {
    const kept = keepConversation(
      [
        { role: 'user', content: 'x' },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't1', name: 'fs_read', input: {} }],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a'.repeat(5_000) }],
        },
      ],
      { maxTokens: 40_000, maxToolResultChars: 100 },
    )
    const result = ((kept?.conversation ?? []) as TextMessage[])[2]?.content ?? ''
    expect(result.length).toBeLessThan(200)
    expect(result).toContain('recortado: 4900 caracteres más')
  })

  it('above maxTokens, cuts the oldest turns, keeps the last ones and starts with the user', () => {
    const big = 'b'.repeat(8_000)
    const conversation = Array.from({ length: 10 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `${i}:${big}`,
    }))
    const kept = keepConversation(conversation, { maxTokens: 5_000, maxToolResultChars: 2_000 })
    const messages = kept?.conversation as TextMessage[]

    // El aviso del corte suma unos pocos tokens.
    expect(estimateTokens(messages as AnthropicMessage[])).toBeLessThanOrEqual(5_100)
    expect(messages[0]?.role).toBe('user')
    expect(messages[0]?.content).toMatch(/^\[Se recortó el historial más viejo/)
    expect(messages.at(-1)?.content.startsWith('9:')).toBe(true)
    expect(kept?.turns).toBe(messages.length)
  })

  it('even when the last exchange alone is too big, it keeps it', () => {
    const huge = 'h'.repeat(100_000)
    const kept = keepConversation(
      [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'user', content: huge },
        { role: 'assistant', content: huge },
      ],
      { maxTokens: 1_000, maxToolResultChars: 2_000 },
    )
    expect((kept?.conversation ?? []) as unknown[]).toHaveLength(2)
  })

  it('nothing to keep: undefined', () => {
    expect(keepConversation([], LIMITS)).toBeUndefined()
    expect(keepConversation('otra cosa', LIMITS)).toBeUndefined()
  })

  it('is what AnthropicProvider keeps', () => {
    const provider = new AnthropicProvider({ id: 'x', model: 'm', apiKey: 'sk' })
    expect(provider.keepConversation([{ role: 'user', content: 'hola' }], LIMITS)).toEqual({
      conversation: [{ role: 'user', content: 'hola' }],
      turns: 1,
    })
  })
})
