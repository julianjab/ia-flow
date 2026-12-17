import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import EnableFlowBlock from '../EnableFlowBlock.vue'

const installation = {
  id: 7,
  account: { login: 'acme', type: 'Organization' as const },
  can_admin: true,
  runner: { url: null, own: false },
}
const repos = [
  { id: 1, full_name: 'acme/api', flow: false },
  { id: 2, full_name: 'acme/web', flow: false },
]

const render = () => mount(EnableFlowBlock, { props: { installation, repos, busy: false } })

describe('EnableFlowBlock', () => {
  it('prende un Project de la cuenta con los repos elegidos', async () => {
    const w = render()
    expect(w.get('[data-test="enable"]').attributes('disabled')).toBeDefined()
    await w.get('[data-test="project-number"]').setValue('3')
    await w.findAll('.filter-chip')[1]?.trigger('click')
    await w.get('[data-test="enable"]').trigger('click')
    expect(w.emitted('enable')).toEqual([
      [
        { kind: 'project', id: '3' },
        {
          enabled: true,
          board: { owner_kind: 'orgs', owner: 'acme', number: 3 },
          repos: ['acme/web'],
        },
      ],
    ])
  })

  it('prende un repo sin flujo con su id como ámbito', async () => {
    const w = render()
    await w.findAll('[role="radio"]')[1]?.trigger('click')
    await w.get('[data-test="repo-pick"]').setValue('acme/api')
    await w.get('[data-test="enable"]').trigger('click')
    expect(w.emitted('enable')).toEqual([
      [
        { kind: 'repo', id: '1' },
        { enabled: true, board: { owner: 'acme', repo: 'api' } },
      ],
    ])
  })
})
