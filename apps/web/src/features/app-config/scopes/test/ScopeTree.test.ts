import type { AppScopeSummary } from '@ia-flow/shared'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { scopeTree } from '../../model/scopeTree'
import ScopeTree from '../ScopeTree.vue'

const web: AppScopeSummary = {
  kind: 'project',
  id: '2',
  template: 'desarrollo',
  source_id: 'app-1-project-2',
  board: { owner_kind: 'orgs', owner: 'acme', number: 2 },
  repos: ['acme/tienda-web', 'acme/app-movil'],
  paused: false,
}
const own: AppScopeSummary = {
  kind: 'repo',
  id: '10',
  template: 'desarrollo',
  source_id: 'app-1-repo-10',
  board: { owner: 'acme', repo: 'tienda-web' },
  repos: ['acme/tienda-web'],
  separated_from: { kind: 'project', id: '2' },
  paused: false,
}
const repos = [
  { id: 10, full_name: 'acme/tienda-web', flow: true },
  { id: 11, full_name: 'acme/app-movil', flow: true },
  { id: 12, full_name: 'acme/docs', flow: false },
]

function render(canAdmin = true) {
  return mount(ScopeTree, {
    props: {
      tree: scopeTree([web, own], repos),
      installationId: 7,
      repoIds: new Map(repos.map((r) => [r.full_name, r.id])),
      canAdmin,
      busy: false,
    },
    global: { stubs: { RouterLink: true } },
  })
}

describe('ScopeTree', () => {
  it('cada repo del proyecto dice qué flujo corre en él', () => {
    const w = render()
    const children = w.findAll('[data-test="child"]').map((c) => c.text())
    expect(children[0]).toContain('acme/tienda-web')
    expect(children[0]).toContain('Propio')
    expect(children[0]).toContain('Volver al proyecto')
    expect(children[1]).toContain('Sigue a acme #2')
    expect(children[1]).toContain('Separar')
    expect(w.find('[data-test="idle-repo"]').text()).toContain('acme/docs')
  })

  it('emite separar, volver y prender con el ámbito de cada repo', async () => {
    const w = render()
    const buttons = (label: string) => w.findAll('button').filter((b) => b.text() === label)
    await buttons('Separar')[0]?.trigger('click')
    await buttons('Volver al proyecto')[0]?.trigger('click')
    await w.find('[data-test="idle-repo"] [role="switch"]').trigger('click')
    expect(w.emitted('act')).toEqual([
      [{ type: 'separate', fullName: 'acme/app-movil', repoId: 11, project: 'acme #2' }],
      [{ type: 'return', id: '10', fullName: 'acme/tienda-web', project: 'acme #2' }],
      [{ type: 'enable-repo', fullName: 'acme/docs', repoId: 12 }],
    ])
  })

  it('filtra por tipo y por nombre', async () => {
    const w = render()
    await w.findAll('[role="radio"]')[2]?.trigger('click')
    expect(w.find('[data-test="project"]').exists()).toBe(false)
    expect(w.find('[data-test="idle-repo"]').exists()).toBe(true)
    await w.findAll('[role="radio"]')[0]?.trigger('click')
    await w.find('input[type="search"]').setValue('movil')
    expect(w.find('[data-test="project"]').exists()).toBe(true)
    expect(w.find('[data-test="idle-repo"]').exists()).toBe(false)
  })

  it('quien sólo lee ve todo, sin poder cambiar nada', () => {
    const w = render(false)
    const controls = w.findAll('.row button')
    expect(controls.length).toBeGreaterThan(0)
    expect(controls.every((b) => b.attributes('disabled') !== undefined)).toBe(true)
  })
})
