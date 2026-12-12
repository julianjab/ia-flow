import type { HookSource } from '@ia-flow/shared'

/**
 * Cómo se le manda un evento a una fuente, para copiar: un `curl` firmado con `openssl`, con el
 * secreto en una variable de entorno (nunca escrito en el comando). Puro.
 */
export function curlExample(origin: string, source: HookSource, event = 'lead_created'): string {
  return [
    `export SECRET='<el secreto de ${source.name}>'`,
    `BODY='{"lead_id": 1, "pais": "CO"}'`,
    'TS=$(date +%s)',
    `SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')`,
    `curl -X POST '${origin}${source.path}' \\`,
    `  -H 'content-type: application/json' \\`,
    `  -H "x-ia-flow-timestamp: $TS" \\`,
    `  -H "x-ia-flow-signature: sha256=$SIG" \\`,
    `  -H 'x-ia-flow-event: ${event}' \\`,
    `  -d "$BODY"`,
  ].join('\n')
}
