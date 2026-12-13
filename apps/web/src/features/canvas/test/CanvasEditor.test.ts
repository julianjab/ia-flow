import { flushPromises, mount } from '@vue/test-utils'
import { AxiosError, AxiosHeaders } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

const api = vi.hoisted(() => ({
  getEventTypes: vi.fn(),
  getSavedConditions: vi.fn(),
  getCatalogActions: vi.fn(),
  getCompositeActions: vi.fn(),
  getHookSourceNames: vi.fn(),
  getPipelines: vi.fn(),
  getEventSchema: vi.fn(),
  getEventSamples: vi.fn(),
  getPipelineEvents: vi.fn(),
  getSettings: vi.fn(),
  getChain: vi.fn(),
  savePipeline: vi.fn(),
  deletePipeline: vi.fn(),
}))
vi.mock('@/features/canvas/api', () => api)

import CanvasEditor from '../CanvasEditor.vue'
import InputsPicker from '../InputsPicker.vue'
import StepList from '../StepList.vue'

const AVISAR = {
  id: 'avisar',
  name: 'Avisar y anotar',
  description: 'deja una nota',
  params: [{ name: 'texto', label: 'Texto', type: 'text' }],
  steps: [{ kind: 'log', text: '{{params.texto}}' }],
  used_by: [],
}

const PIPELINE = {
  id: 'p1',
  name: 'Deploy',
  on: 'github.issue_comment',
  uses: ['not-echo'],
  when: [{ field: 'comment.body', op: 'contains', value: '/deploy' }],
  steps: [{ kind: 'action', action: 'comment', with: { body: 'hola' } }],
  enabled: false,
  created_at: '',
  updated_at: '',
}

function unprocessable(message: string) {
  const headers = new AxiosHeaders()
  return new AxiosError('422', 'ERR', undefined, undefined, {
    status: 422,
    statusText: 'Unprocessable',
    data: { error: message },
    headers,
    config: { headers },
  })
}

async function render(id = 'p1') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/o/:installation/eventos', name: 'canvas', component: { template: '<p/>' } },
      { path: '/o/:installation/eventos/:id', name: 'canvas-pipeline', component: CanvasEditor },
    ],
  })
  await router.push(`/o/7/eventos/${id}`)
  const w = mount(CanvasEditor, { props: { installation: '7', id }, global: { plugins: [router] } })
  await flushPromises()
  return w
}

describe('CanvasEditor', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.getSettings.mockResolvedValue({ limits: { max_depth: 2 } })
    api.getCompositeActions.mockResolvedValue([AVISAR])
    api.getEventTypes.mockResolvedValue([
      { type: 'github.issue_comment', origins: ['seen'], samples: 2 },
    ])
    api.getSavedConditions.mockResolvedValue({
      bot: 'ia-flow[bot]',
      conditions: [
        {
          id: 'not-echo',
          name: 'No es eco',
          description: 'El evento no lo causó el propio runner.',
          when: [{ field: 'actor', op: 'neq', value: '{{runner.bot}}' }],
          proposed: [{ label: 'o el runner no escribió ahí', detail: 'Llega con F2.' }],
          caveats: ['Lo que un agente escribe con gh en bash no queda en el registro.'],
        },
      ],
    })
    api.getHookSourceNames.mockResolvedValue(['acme-eco'])
    api.getCatalogActions.mockResolvedValue({
      providers: ['claude-cli', 'codex'],
      repos: ['acme/api', 'acme/web'],
      actions: [
        {
          id: 'comment',
          description: 'Comenta',
          input: { type: 'object', properties: { body: { type: 'string' } } },
          writes: true,
          use: 'raw',
          needs: ['un issue o PR'],
        },
        {
          id: 'fs_read',
          description: 'Lee un archivo',
          input: { type: 'object' },
          writes: false,
          use: 'agent',
          needs: ['el worktree de una task'],
        },
      ],
    })
    api.getPipelines.mockResolvedValue({ pipelines: [PIPELINE], inMemory: false })
    api.getPipelineEvents.mockResolvedValue([
      {
        id: 'pong',
        type: 'github.issue_comment',
        occurred_at: '2026-12-11T10:00:00Z',
        summary: { actor: 'ia-flow[bot]' },
        verdict: 'mismatch',
        reason: 'no cumple: No es eco (actor vino "ia-flow[bot]")',
      },
      {
        id: 'ping',
        type: 'github.issue_comment',
        occurred_at: '2026-12-11T09:59:00Z',
        summary: { actor: 'ana' },
        verdict: 'ran',
      },
      {
        id: 'quiet',
        type: 'github.issue_comment',
        occurred_at: '2026-12-11T09:58:00Z',
        summary: { actor: 'luis' },
        verdict: 'ran',
        notes: [
          { kind: 'log', text: 'visto por luis' },
          { kind: 'ignored', text: 'ignorado por ok' },
        ],
      },
      {
        id: 'capped',
        type: 'github.issue_comment',
        occurred_at: '2026-12-11T09:57:00Z',
        summary: { actor: 'ana' },
        verdict: 'exhausted',
        reason: 'agotó su tope de 1 corrida',
        notes: [{ kind: 'log', text: 'para la clave 2' }],
      },
    ])
    api.getEventSchema.mockResolvedValue({
      type: 'github.issue_comment',
      source: 'inferred',
      samples: 2,
      fields: [
        { path: 'actor', type: 'string' },
        { path: 'comment.body', type: 'string' },
      ],
    })
    api.getEventSamples.mockResolvedValue([
      {
        eventId: 'a',
        recordedAt: '2026-12-01T10:00:00Z',
        payload: { actor: 'ana', comment: { body: '/deploy' } },
      },
      {
        eventId: 'b',
        recordedAt: '2026-12-01T10:00:00Z',
        payload: { actor: 'ana', comment: { body: 'lgtm' } },
      },
    ])
  })

  it('«usa: No es eco ▸» se despliega con lo que pide, el login, sus límites y lo propuesto', async () => {
    const w = await render()
    expect((w.get('[data-test="uses-not-echo"]').element as HTMLInputElement).checked).toBe(true)
    expect(w.find('[data-test="proposed"]').exists()).toBe(false)
    await w.get('[data-test="uses-open-not-echo"]').trigger('click')
    const more = w.get('.up__more').text()
    expect(more).toContain('actor no es {{runner.bot}}')
    expect(more).toContain('ia-flow[bot]')
    expect(w.get('[data-test="proposed"]').text()).toContain('Propuesta')
    expect(w.find('[data-test="proposed"] input').exists()).toBe(false)
    const caveat = w.get('[data-test="caveat"]').text()
    expect(caveat).toContain('Límite')
    expect(caveat).toContain('gh en bash')
  })

  it('el estado del evento va en una línea', async () => {
    const w = await render()
    expect(w.get('[data-test="event-status"]').text()).toBe(
      'Campos de 2 muestras · prueba en seco con 2',
    )
  })

  it('activar una guardada sin condiciones pide confirmar; «Activar igual» guarda sólo «activa»', async () => {
    const bare = { ...PIPELINE, when: [] }
    api.getPipelines.mockResolvedValue({ pipelines: [bare], inMemory: false })
    api.savePipeline.mockImplementation(async (_i: string, _id: string, input: object) => ({
      ...bare,
      ...input,
    }))
    const w = await render()
    await w.get('[data-test="canvas-name"]').setValue('Deploy editado')
    const toggle = w.get('[data-test="canvas-enabled"]')
    await toggle.setValue(true)
    expect((toggle.element as HTMLInputElement).checked).toBe(false)
    expect(w.get('[data-test="no-conditions"]').text()).toContain(
      'Sin condiciones: corre con cualquier github.issue_comment que no sea eco',
    )
    await w.get('[data-test="enable-anyway"]').trigger('click')
    await flushPromises()
    // Guarda lo guardado con «activa», no el nombre que se está editando.
    expect(api.savePipeline).toHaveBeenCalledWith(
      '7',
      'p1',
      expect.objectContaining({ name: 'Deploy', enabled: true }),
    )
    expect((w.get('[data-test="canvas-enabled"]').element as HTMLInputElement).checked).toBe(true)
    expect(w.get('[data-test="enabled-hint"]').text()).toContain('guardado')
    expect(w.get('[data-test="canvas-status"]').text()).toBe('Cambios sin guardar')
    expect(w.find('[data-test="no-conditions"]').exists()).toBe(true)
  })

  it('con condiciones guardadas, el switch guarda «activa» sin preguntar; si falla, vuelve', async () => {
    api.savePipeline.mockRejectedValueOnce(unprocessable('no carga'))
    const w = await render()
    await w.get('[data-test="canvas-enabled"]').setValue(true)
    await flushPromises()
    expect(w.find('[data-test="no-conditions"]').exists()).toBe(false)
    expect((w.get('[data-test="canvas-enabled"]').element as HTMLInputElement).checked).toBe(false)
    expect(w.get('[data-test="save-error"]').text()).toContain('no carga')
    api.savePipeline.mockImplementation(async (_i: string, _id: string, input: object) => ({
      ...PIPELINE,
      ...input,
    }))
    await w.get('[data-test="canvas-enabled"]').setValue(true)
    await flushPromises()
    expect((w.get('[data-test="canvas-enabled"]').element as HTMLInputElement).checked).toBe(true)
    expect(w.get('[data-test="canvas-status"]').text()).toBe('Todo guardado')
  })

  it('en una nueva, el switch no guarda: «Se crea activa», y avisa sin condiciones sólo con evento', async () => {
    const w = await render('nueva')
    await w.get('[data-test="canvas-enabled"]').setValue(true)
    expect(w.find('[data-test="no-conditions"]').exists()).toBe(false)
    await w.get('[data-test="canvas-enabled"]').setValue(false)
    await w.get('[data-test="event-picker"] [data-test="combobox"]').trigger('click')
    await w.get('[data-test="option-github.issue_comment"]').trigger('click')
    await flushPromises()
    await w.get('[data-test="canvas-enabled"]').setValue(true)
    expect(w.find('[data-test="no-conditions"]').exists()).toBe(true)
    await w.get('[data-test="add-first-condition"]').trigger('click')
    expect(w.findAll('.cc__leaf')).toHaveLength(1)
    await w.get('[data-test="canvas-enabled"]').setValue(true)
    expect(api.savePipeline).not.toHaveBeenCalled()
    expect(w.get('[data-test="enabled-hint"]').text()).toBe('se activa al crearla')
  })

  it('si el runner guarda el lienzo en memoria, lo avisa', async () => {
    api.getPipelines.mockResolvedValue({ pipelines: [PIPELINE], inMemory: true })
    const w = await render()
    expect(w.get('[data-test="memory-notice"]').text()).toContain('en memoria')
  })

  it('el pie es una línea: Eliminar va en «…» y la confirmación la reemplaza', async () => {
    api.deletePipeline.mockResolvedValue(undefined)
    const w = await render()
    const foot = w.get('[data-test="canvas-footer"]')
    expect(foot.find('[data-test="delete-canvas"]').exists()).toBe(false)
    await foot.get('[data-test="more"]').trigger('click')
    await w.get('[data-test="more-delete"]').trigger('click')
    expect(w.find('[data-test="save-canvas"]').exists()).toBe(false)
    expect(w.get('[data-test="canvas-footer"]').text()).toContain('¿Eliminar «Deploy»?')
    await w.get('[data-test="delete-canvas"]').trigger('click')
    await flushPromises()
    expect(api.deletePipeline).toHaveBeenCalledWith('7', 'p1')
  })

  it('el «…» de un paso lo cambia a emitir y lo quita', async () => {
    const w = await render()
    await w.get('[data-test="step-0"] [data-test="more"]').trigger('click')
    await w.get('[data-test="more-kind:emit"]').trigger('click')
    expect(w.get('[data-test="step-0"] .iaf-chip').text()).toBe('emitir')
    await w.get('[data-test="step-0"] [data-test="more"]').trigger('click')
    await w.get('[data-test="more-remove"]').trigger('click')
    expect(w.find('[data-test="step-0"]').exists()).toBe(false)
  })

  it('la prueba en seco va plegada con la cuenta; abierta dice qué muestra pasa y por qué no la otra', async () => {
    const w = await render()
    expect(w.get('[data-test="dry-run-summary"]').text()).toBe('pasan 1 de 2')
    expect(w.find('[data-test="sample-b"]').exists()).toBe(false)
    await w.get('[data-test="dry-run-open"]').trigger('click')
    expect(w.get('[data-test="sample-b"]').text()).toContain('comment.body contains "/deploy"')
  })

  it('un 422 del runner se muestra tal cual', async () => {
    api.savePipeline.mockRejectedValue(unprocessable('la acción «comment» no existe'))
    const w = await render()
    await w.get('[data-test="canvas-name"]').setValue('Deploy 2')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(w.get('[data-test="save-error"]').text()).toContain('la acción «comment» no existe')
  })

  it('una nueva no se guarda sin nombre, evento y un paso', async () => {
    const w = await render('nueva')
    expect(w.get('[data-test="canvas-status"]').text()).toBe('Falta: nombre, evento, un paso')
    expect(w.get('[data-test="save-canvas"]').attributes('disabled')).toBeDefined()
  })

  it('«+ Paso» nace sin acción, con la lista abierta, y Guardar dice qué falta hasta elegirla', async () => {
    const w = await render()
    await w.get('[data-test="add-step"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-test="step-1"] [data-test="option-comment"]').exists()).toBe(true)
    expect(w.get('[data-test="canvas-status"]').text()).toBe('Falta: acción del paso 2')
    expect(w.get('[data-test="save-canvas"]').attributes('disabled')).toBeDefined()

    await w.get('[data-test="step-1"] [data-test="option-comment"]').trigger('click')
    expect(w.get('[data-test="canvas-status"]').text()).toBe('Cambios sin guardar')
  })

  it('un «anotar» vacío en «si falla» apaga Guardar, venga guardado o recién agregado', async () => {
    api.getPipelines.mockResolvedValue({
      pipelines: [{ ...PIPELINE, on_error: [{ kind: 'log', text: '' }] }],
      inMemory: false,
    })
    const w = await render()
    expect(w.get('[data-test="canvas-status"]').text()).toBe('Falta: texto del paso 1 si falla')
    expect(w.get('[data-test="save-canvas"]').attributes('disabled')).toBeDefined()

    api.getPipelines.mockResolvedValue({ pipelines: [PIPELINE], inMemory: false })
    const fresh = await render()
    await fresh.get('[data-test="add-error-step"]').trigger('click')
    await flushPromises()
    expect(fresh.get('[data-test="canvas-status"]').text()).toBe('Falta: texto del paso 1 si falla')
    expect(fresh.get('[data-test="save-canvas"]').attributes('disabled')).toBeDefined()
  })

  it('«+ Condición» nace sin campo, con la lista abierta, y Guardar dice qué falta', async () => {
    const w = await render()
    await w.get('[data-test="add-condition"]').trigger('click')
    await flushPromises()
    expect(w.findAll('[data-test="combobox-search"]')).toHaveLength(1)
    expect(w.get('[data-test="canvas-status"]').text()).toBe('Falta: campo de una condición')
  })

  it('el paso ofrece las acciones sin las del agente, con escribe y requiere abajo', async () => {
    const w = await render()
    await w.get('[data-test="step-0-action"] [data-test="combobox"]').trigger('click')
    const options = w.findAll('[data-test="step-0"] [data-test^="option-"]')
    expect(options.map((o) => o.attributes('data-test'))).toEqual(['option-comment'])
    expect(options[0]?.text()).toContain('escribe')
    expect(options[0]?.text()).toContain('requiere un issue o PR')
  })

  it('«Lo que llegó» dice si corrió o por qué no, y una nueva no lo muestra', async () => {
    const w = await render()
    expect(w.get('[data-test="events-summary"]').text()).toBe('Los últimos 4')
    expect(w.get('[data-test="event-pong"]').text()).toContain('No corrió')
    expect(w.get('[data-test="event-pong"]').text()).toContain('no cumple: No es eco')
    expect(w.get('[data-test="event-ping"]').text()).toContain('Corrió')
    const fresh = await render('nueva')
    expect(fresh.find('[data-test="pipeline-events"]').exists()).toBe(false)
  })

  it('muestra los topes de la org que hereda y guarda los propios', async () => {
    api.savePipeline.mockImplementation(async (_i: string, _id: string, input: object) => ({
      ...PIPELINE,
      ...input,
    }))
    const w = await render()
    expect(w.get('[data-test="pipeline-limits-summary"]').text()).toBe(
      'los de la org: profundidad 2',
    )
    await w.get('[data-test="pipeline-limits-open"]').trigger('click')
    const depth = w.get('[data-test="pipeline-max-depth"]')
    expect(depth.attributes('placeholder')).toBe('org: 2')
    ;(depth.element as HTMLInputElement).value = '4'
    await depth.trigger('change')
    expect(w.get('[data-test="pipeline-limits-summary"]').text()).toBe('propios: profundidad 4')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.savePipeline.mock.calls.at(-1)?.[2]).toMatchObject({ limits: { max_depth: 4 } })
  })

  it('acota a los repos tildados (T45); ninguno, de todos', async () => {
    api.savePipeline.mockImplementation(async (_i: string, _id: string, input: object) => ({
      ...PIPELINE,
      ...input,
    }))
    const w = await render()
    expect(w.get('[data-test="repos-picker"]').text()).toContain('· todos')
    await w.get('[data-test="repo-acme/web"]').trigger('click')
    expect(w.get('[data-test="repo-acme/web"]').attributes('aria-pressed')).toBe('true')
    expect(w.get('[data-test="repos-picker"]').text()).toContain('· acme/web')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.savePipeline.mock.calls.at(-1)?.[2]).toMatchObject({ repos: ['acme/web'] })
  })

  it('la clave y su tope se ven plegados y se conservan al guardar otra cosa', async () => {
    const keyed = { ...PIPELINE, key: '{{issue.number}}', max_runs: { max: 1, on_exhausted: [] } }
    api.getPipelines.mockResolvedValue({ pipelines: [keyed], inMemory: false })
    api.savePipeline.mockImplementation(async (_i: string, _id: string, input: object) => ({
      ...keyed,
      ...input,
    }))
    const w = await render()
    expect(w.get('[data-test="key-summary"]').text()).toBe('issue.number · 1 vez')
    await w.get('[data-test="canvas-name"]').setValue('Una vez por issue')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.savePipeline.mock.calls.at(-1)?.[2]).toMatchObject({
      key: '{{issue.number}}',
      max_runs: { max: 1 },
    })
  })

  it('una corrida ignorada se lee «Ignorado», con sus entradas de log', async () => {
    const w = await render()
    const quiet = w.get('[data-test="event-quiet"]').text()
    expect(quiet).toContain('Ignorado')
    expect(w.get('[data-test="note-quiet-0"]').text()).toBe('log: visto por luis')
    expect(w.get('[data-test="note-quiet-1"]').text()).toBe('ignorado por ok')
  })

  it('una que agotó su tope se lee «Tope», con el motivo y la clave, y no como corrida', async () => {
    const w = await render()
    const capped = w.get('[data-test="event-capped"]')
    expect(capped.text()).toContain('Tope')
    expect(capped.text()).toContain('agotó su tope de 1 corrida')
    expect(capped.text()).not.toContain('Corrió')
    expect(capped.get('.pe__glyph').classes()).toContain('pe__glyph--cap')
    expect(w.get('[data-test="note-capped-0"]').text()).toBe('log: para la clave 2')
  })

  it('un paso cambia a anotar (con su texto) o a ignorar, y «Si un paso falla» guarda on_error', async () => {
    api.savePipeline.mockImplementation(async (_i: string, _id: string, input: object) => ({
      ...PIPELINE,
      ...input,
    }))
    const w = await render()
    await w.get('[data-test="step-0"] [data-test="more"]').trigger('click')
    await w.get('[data-test="more-kind:log"]').trigger('click')
    expect(w.get('[data-test="step-0"] .iaf-chip').text()).toBe('anotar')
    await w.get('[data-test="step-0-log"]').setValue('hola {{actor}}')
    await w.get('[data-test="step-0-log"]').trigger('change')

    expect(w.find('[data-test="error-step-0"]').exists()).toBe(false)
    await w.get('[data-test="add-error-step"]').trigger('click')
    expect(w.get('[data-test="error-step-0"] .iaf-chip').text()).toBe('anotar')
    await w.get('[data-test="error-step-0"] [data-test="more"]').trigger('click')
    await w.get('[data-test="more-kind:ignore"]').trigger('click')
    expect(w.get('[data-test="error-step-0"]').text()).toContain('ignorado por error')

    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.savePipeline.mock.calls.at(-1)?.[2]).toMatchObject({
      steps: [{ kind: 'log', text: 'hola {{actor}}' }],
      on_error: [{ kind: 'ignore' }],
    })
  })

  it('la entrada y un paso «acción compuesta» con sus parámetros se guardan', async () => {
    api.savePipeline.mockImplementation(async (_i: string, _id: string, input: object) => ({
      ...PIPELINE,
      ...input,
    }))
    const w = await render()
    expect(w.get('[data-test="inputs-summary"]').text()).toBe('ninguna')
    w.findComponent(InputsPicker).vm.$emit('update:modelValue', { pais: 'comment.body' })
    await flushPromises()
    expect(w.get('[data-test="inputs-summary"]').text()).toBe('pais ← comment.body')

    const steps = w.findAllComponents(StepList)[0]
    steps?.vm.$emit('update', [...PIPELINE.steps, { kind: 'composite', id: '', with: {} }])
    await flushPromises()
    expect(w.get('[data-test="canvas-status"]').text()).toBe('Falta: acción compuesta del paso 2')
    await w.get('[data-test="step-1-composite"] button').trigger('click')
    await w.get('[data-test="step-1"] [data-test="option-avisar"]').trigger('click')
    expect(w.get('[data-test="canvas-status"]').text()).toBe('Falta: Texto del paso 2')
    const texto = w.get('[data-test="step-1-param-input-texto"]')
    ;(texto.element as HTMLInputElement).value = 'lead de {{input.pais}}'
    await texto.trigger('change')
    expect(w.get('[data-test="canvas-status"]').text()).toBe('Cambios sin guardar')

    await w.get('form').trigger('submit')
    await flushPromises()
    expect(api.savePipeline.mock.calls.at(-1)?.[2]).toMatchObject({
      inputs: { pais: 'comment.body' },
      steps: [
        ...PIPELINE.steps,
        { kind: 'composite', id: 'avisar', with: { texto: 'lead de {{input.pais}}' } },
      ],
    })
  })
})
