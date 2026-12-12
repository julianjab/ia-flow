import type { EventSampleInfo, EventSchema } from '@ia-flow/shared'
import { type Ref, ref, watch } from 'vue'
import { extractErrorMessage } from '@/composables/extractErrorMessage'
import { getEventSamples, getEventSchema } from '@/features/canvas/api'

/**
 * El esquema y las muestras del tipo de evento elegido (de ahí salen los campos y la prueba en
 * seco), releídos cada vez que el tipo cambia. Una respuesta vieja que llega tarde se descarta.
 */
export function useEventSchema(installation: () => string, type: () => string | undefined) {
  const schema: Ref<EventSchema | null> = ref(null)
  const samples = ref<EventSampleInfo[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  let asked = 0
  watch(type, async (current) => {
    const ticket = ++asked
    schema.value = null
    samples.value = []
    error.value = null
    if (!current) return
    loading.value = true
    try {
      const [s, list] = await Promise.all([
        getEventSchema(installation(), current),
        getEventSamples(installation(), current),
      ])
      if (ticket !== asked) return
      schema.value = s
      samples.value = list
    } catch (err) {
      if (ticket === asked) error.value = extractErrorMessage(err)
    } finally {
      if (ticket === asked) loading.value = false
    }
  })
  return { schema, samples, loading, error }
}
