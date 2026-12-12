import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  getSources: vi.fn(),
  createSource: vi.fn(),
  rotateSecret: vi.fn(),
  deleteSource: vi.fn(),
  runnerOrigin: () => 'https://runner.test',
}))
vi.mock('@/features/sources/api', () => api)

import { curlExample } from '../curl'
import SourcesList from '../SourcesList.vue'

const ACME = {
  name: 'acme',
  id_field: 'lead_id',
  created_at: '2026-12-12T00:00:00Z',
  rotated_at: '2026-12-12T00:00:00Z',
  path: '/hooks/7/acme',
}

async function render() {
  const w = mount(SourcesList, { props: { installation: '7' } })
  await flushPromises()
  return w
}

beforeEach(() => {
  vi.clearAllMocks()
  api.getSources.mockResolvedValue([ACME])
})

describe('SourcesList', () => {
  it('lists each source with its path, and never a secret', async () => {
    const w = await render()
    expect(w.get('[data-test="source-acme"]').text()).toContain('/hooks/7/acme')
    expect(w.find('[data-test="source-secret"]').exists()).toBe(false)
  })

  it('creating shows the secret once, with a curl that does not include it', async () => {
    api.createSource.mockResolvedValue({ source: ACME, secret: 'whsec_nuevo' })
    const w = await render()
    await w.get('[data-test="source-name"]').setValue(' acme ')
    await w.get('[data-test="source-id-field"]').setValue('lead_id')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.createSource).toHaveBeenCalledWith('7', { name: 'acme', id_field: 'lead_id' })
    expect(w.get('[data-test="secret-value"]').text()).toBe('whsec_nuevo')
    const curl = w.get('[data-test="curl"]').text()
    expect(curl).toContain("curl -X POST 'https://runner.test/hooks/7/acme'")
    expect(curl).not.toContain('whsec_nuevo')

    await w.get('[data-test="close-secret"]').trigger('click')
    expect(w.find('[data-test="source-secret"]').exists()).toBe(false)
  })

  it('rotating and deleting ask first', async () => {
    api.rotateSecret.mockResolvedValue({ source: ACME, secret: 'whsec_otro' })
    const w = await render()
    await w.get('[data-test="rotate-acme"]').trigger('click')
    expect(api.rotateSecret).not.toHaveBeenCalled()
    await w.get('[data-test="confirm-source"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-test="secret-value"]').text()).toBe('whsec_otro')

    await w.get('[data-test="delete-acme"]').trigger('click')
    await w.get('[data-test="confirm-source"]').trigger('click')
    await flushPromises()
    expect(api.deleteSource).toHaveBeenCalledWith('7', 'acme')
    expect(w.find('[data-test="source-secret"]').exists()).toBe(false)
  })
})

describe('curlExample', () => {
  it('signs timestamp.body with openssl and sends the four headers', () => {
    const curl = curlExample('https://runner.test', ACME)
    expect(curl).toContain(`printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET"`)
    expect(curl).toContain('-H "x-ia-flow-signature: sha256=$SIG"')
    expect(curl).toContain("-H 'x-ia-flow-event: lead_created'")
  })
})
