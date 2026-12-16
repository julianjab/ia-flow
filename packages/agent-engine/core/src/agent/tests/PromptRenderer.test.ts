import { describe, expect, it } from 'vitest'
import { createEvent } from '../../events/DomainEvent.js'
import { EventBus } from '../../events/EventBus.js'
import type { PipelineExecutionContext } from '../../pipeline/Runnable.js'
import { PromptRenderer, withKeyedBrief } from '../PromptRenderer.js'

const ctx: PipelineExecutionContext = {
  event: createEvent('issue.opened', { issue: { number: 7 } }),
  steps: { triage: { label: 'bug' } },
  bus: new EventBus(),
  pipelineId: 'p',
}

describe('PromptRenderer', () => {
  it('resolves placeholders against the payload, steps, variables and input — and leaves the rest', () => {
    const { prompt } = new PromptRenderer().render(
      '#{{issue.number}} {{steps.triage.label}} {{variables.repo}} {{input.focus}} {{nope}}',
      ctx,
      { focus: 'tests' },
      { repo: { value: 'ia-tools', full: 'acme/ia-tools' } },
      [],
    )
    expect(prompt).toBe('#7 bug acme/ia-tools tests {{nope}}')
  })

  it('takes system prompts inline or from the catalog, and drops the ones it cannot resolve', () => {
    const renderer = new PromptRenderer({
      resolve: (id) => (id === 'style' ? 'Escribí en español.' : undefined),
    })
    const { systemPrompts } = renderer.render('p', ctx, {}, {}, [
      { text: 'Sos un revisor.' },
      { id: 'style' },
      { id: 'missing' },
    ])
    expect(systemPrompts).toEqual(['Sos un revisor.', 'Escribí en español.'])
    expect(new PromptRenderer().render('p', ctx, {}, {}, [{ id: 'style' }]).systemPrompts).toEqual(
      [],
    )
  })
})

describe('withKeyedBrief', () => {
  const briefs = { key: 'reason', texts: { arrival: 'Llegó.', reentry: 'Volvió de {{from}}.' } }

  it('antepone el brief del valor del campo, para que se interpole con el prompt', () => {
    expect(withKeyedBrief('Prompt', briefs, { reason: 'reentry' })).toBe(
      'Volvió de {{from}}.\n\nPrompt',
    )
  })

  it('sin ese valor usa `default`; sin `default`, ninguno', () => {
    expect(withKeyedBrief('Prompt', briefs, { reason: 'otra' })).toBe('Prompt')
    expect(withKeyedBrief('Prompt', briefs, {})).toBe('Prompt')
    const withDefault = { ...briefs, texts: { ...briefs.texts, default: 'Por las dudas.' } }
    expect(withKeyedBrief('Prompt', withDefault, { reason: 'otra' })).toBe(
      'Por las dudas.\n\nPrompt',
    )
  })

  it('una ruta punteada y un valor numérico', () => {
    const byPr = { key: 'task.pr', texts: { '7': 'El PR 7.' } }
    expect(withKeyedBrief('Prompt', byPr, { task: { pr: 7 } })).toBe('El PR 7.\n\nPrompt')
  })
})
