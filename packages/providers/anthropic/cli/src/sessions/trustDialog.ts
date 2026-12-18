/**
 * El diálogo de confianza de Claude Code ("Is this a project you created or one you trust?"): el
 * CLI interactivo lo muestra la primera vez que abre un directorio, y `--dangerously-skip-permissions`
 * no lo saltea. Cada task corre en un worktree nuevo, así que una sesión de tmux sin nadie mirando
 * quedaba colgada ahí. El launcher mira el panel apenas arranca y, si lo ve, lo acepta: es lo que
 * ya decidió el operador al poner al agente a trabajar en ese worktree.
 */

/** El texto del diálogo, en sus dos versiones ("Yes, I trust this folder" y la vieja "Do you
 *  trust the files in this folder?"). */
const TRUST_PROMPT = /trust (?:this folder|the files in this folder)/i

/** La opción marcada (`❯`) es la de aceptar: Enter elige ésa y no "No, exit". */
const YES_SELECTED = /❯\s*(?:\d+\.\s*)?Yes\b/
/** La marcada es "No, exit": así abre el diálogo desde Claude Code 2.1.3xx. */
const NO_SELECTED = /❯\s*(?:\d+\.\s*)?No\b/

/** Si `screen` (lo que muestra el panel) es el diálogo de confianza con "Yes" elegido. */
export function isTrustDialog(screen: string): boolean {
  return TRUST_PROMPT.test(screen) && YES_SELECTED.test(screen)
}

/** El título del diálogo, en sus dos versiones: la carpeta viene después. */
const DIALOG_TITLE = /^(?:Accessing workspace:|Do you trust the files in this folder\?)/

/**
 * La carpeta que muestra el diálogo: la primera línea que empieza con `/` DESPUÉS del título (no
 * cualquiera: un error del shell como `/Users/x/.zshrc:12: …` puede estar arriba), y las que la
 * siguen sin una línea vacía en medio (el panel la corta al ancho de la terminal), unidas sin
 * espacios. `undefined` si no hay título o no muestra ninguna.
 */
export function dialogPath(screen: string): string | undefined {
  const lines = screen.split('\n').map((line) => line.trim())
  const title = lines.findIndex((line) => DIALOG_TITLE.test(line))
  if (title < 0) return undefined
  const start = lines.findIndex((line, i) => i > title && line.startsWith('/'))
  if (start < 0) return undefined
  const parts: string[] = []
  for (const line of lines.slice(start)) {
    if (!line) break
    parts.push(line)
  }
  return parts.join('')
}

export function isDialogFor(screen: string, expected: string | string[]): boolean {
  const shown = dialogPath(screen)
  if (shown === undefined) return false
  const norm = (path: string) => path.replace(/\s+/g, '').replace(/\/+$/, '')
  return [expected].flat().some((path) => norm(path) === norm(shown))
}

/** El título del diálogo con que el CLI pide aprobar servidores MCP de un `.mcp.json` del repo,
 *  en sus dos formas («New MCP server found…», «2 new MCP servers found…»), al principio de una
 *  línea. */
const MCP_DIALOG_TITLE = /^\s*(?:\d+\s+)?new MCP servers? found in this project\b/im
/** Y su pie: un menú esperando la elección. */
const MCP_DIALOG_FOOTER = /^\s*Enter to confirm · Esc to (?:cancel|reject)\s*$/m

/** Si `screen` es el diálogo que pide aprobar un MCP del repo: el título y el pie del menú, con
 *  una opción marcada. Un texto que sólo lo menciona (un README que el agente lee) no cuenta. */
export function isProjectMcpDialog(screen: string): boolean {
  return MCP_DIALOG_TITLE.test(screen) && MCP_DIALOG_FOOTER.test(screen) && /❯/.test(screen)
}

/** Si `screen` es el diálogo de confianza con "No, exit" elegido: hay que bajar a "Yes". */
export function isTrustDialogOnNo(screen: string): boolean {
  return TRUST_PROMPT.test(screen) && NO_SELECTED.test(screen)
}

/** Cuántas ↓ como mucho en toda la mirada. El diálogo tiene dos opciones, pero una ↓ que llega
 *  antes de que el CLI lea el teclado se pierde sin redibujar nada: hace falta repetirla. Si el
 *  menú da la vuelta, una ↓ de más vuelve a "No" y la siguiente lo baja otra vez; con "No"
 *  marcado nunca se da Enter, así que el tope sólo acota las teclas. */
const MAX_DOWNS = 4

/** Las ↓ mandadas, la pantalla sobre la que se mandó la última y cuándo (ms de mirada). */
interface DownState {
  downs: number
  lastDown?: string
  lastDownAt?: number
  /** Ya se aceptó la confianza (con `rejectProjectMcp` se sigue mirando por un MCP del repo). */
  accepted: boolean
  /** La última pantalla mostraba el diálogo de confianza (con cualquiera de las dos marcada). */
  onDialog: boolean
  /** Capturas seguidas con "Yes" marcado desde la última que no lo mostraba. */
  yesStreak: number
  /** Ms de mirada en la vuelta actual. */
  waited: number
}

/** El CLI ya espera input: el pie del prompt (con `--dangerously-skip-permissions`, o el de
 *  siempre). Desde acá lo que muestre el panel es del agente: no se mira más. */
const CLI_READY = /bypass permissions on|\? for shortcuts/

/** Si `screen` es el CLI listo, sin ningún diálogo encima. */
export function isCliReady(screen: string): boolean {
  return (
    CLI_READY.test(screen) &&
    !TRUST_PROMPT.test(screen) &&
    !MCP_DIALOG_TITLE.test(screen) &&
    !MCP_DIALOG_FOOTER.test(screen)
  )
}

export interface TrustWatch {
  /** Lo que muestra el panel ahora; tira si la sesión ya no existe. */
  capture(): Promise<string>
  /** Manda Enter al panel. */
  confirm(): Promise<void>
  /** Baja una opción (↓). Sin esto, un diálogo con "No" marcado sólo se deja: nunca se le da
   *  Enter, que elegiría salir. */
  down?(): Promise<void>
  /** La carpeta por la que tiene que preguntar (el worktree de la corrida). Con esto, un diálogo
   *  por otra carpeta no se toca: se llama a `refuse` y se deja de mirar. */
  expectedPath?: string | string[]
  /** Un diálogo por otra carpeta (o que no dice cuál): la sesión no tiene que seguir. */
  refuse?(reason: string): Promise<void>
  /** Los MCP del repo no se aceptan (`rejectProjectMcp`): si el CLI pregunta por uno, `refuse`. */
  rejectProjectMcp?: boolean
  /** Cuánto se mira desde el arranque. Default: 30 s. Si al final el diálogo sigue en pantalla,
   *  se llama a `refuse`: una sesión colgada ahí no avanza sola. */
  timeoutMs?: number
  /** Cada cuánto. Default: 500 ms. */
  pollMs?: number
  /** Cuánto se espera el redibujo de una ↓ antes de mandar otra con "No" todavía marcado.
   *  Default: 1 s. */
  downRetryMs?: number
  /** Qué vio y qué hizo: el estado del diálogo, cada tecla y por qué se negó. Nunca la pantalla. */
  log?(message: string): void
  /** Para de mirar (la sesión se cerró). */
  signal?: AbortSignal
  sleep?: (ms: number) => Promise<void>
}

/**
 * Mira el panel hasta `timeoutMs` y, si aparece el diálogo, lo acepta UNA vez. Devuelve si lo
 * aceptó. Nunca tira: una sesión que ya murió, o que no se pudo leer, sólo deja de mirarse.
 * Si abre con "No, exit" marcado, baja y sólo da Enter cuando la pantalla muestra "Yes" marcado:
 * nunca con "No". Una ↓ que no se redibuja en `downRetryMs` se repite, hasta `MAX_DOWNS` en toda
 * la mirada. Después de una ↓, el Enter espera `downRetryMs` desde la última y "Yes" en dos
 * capturas seguidas: una ↓ que llegó tarde y sigue en cola no puede volver a "No" detrás del Enter.
 * Con `expectedPath`, antes de tocar nada verifica que el diálogo sea por esa carpeta; si no, no
 * presiona nada y llama a `refuse`. Si al vencer `timeoutMs` el diálogo sigue en pantalla, también
 * `refuse`. En cuanto el CLI muestra su prompt listo, deja de mirar: lo que siga es del agente.
 * Un diálogo con otro texto no se reconoce y no se toca.
 */
export async function acceptTrustDialog(watch: TrustWatch): Promise<boolean> {
  const timeoutMs = watch.timeoutMs ?? 30_000
  const pollMs = watch.pollMs ?? 500
  const sleep =
    watch.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.()))
  const state: DownState = { downs: 0, accepted: false, onDialog: false, yesStreak: 0, waited: 0 }
  for (let waited = 0; waited <= timeoutMs; waited += pollMs) {
    if (watch.signal?.aborted) return state.accepted
    state.waited = waited
    const done = await nextStep(watch, state)
    if (done !== undefined) return done
    await sleep(pollMs)
  }
  if (!state.accepted && state.onDialog && !watch.signal?.aborted) {
    const reason = `el diálogo de confianza del CLI sigue abierto después de ${Math.round(timeoutMs / 1000)} s (${state.downs} ↓ mandadas): no avanzó solo`
    watch.log?.(`confianza: sigue abierto al vencer la mirada (${state.downs} ↓): cierro la sesión`)
    await watch.refuse?.(reason)
  }
  return state.accepted
}

/** Una vuelta: `true`/`false` si ya se sabe cómo termina, `undefined` para seguir mirando. Con
 *  `rejectProjectMcp`, después de aceptar se sigue mirando: el diálogo de un MCP del repo viene
 *  después del de confianza. */
async function nextStep(watch: TrustWatch, state: DownState): Promise<boolean | undefined> {
  try {
    const screen = await watch.capture()
    if (isCliReady(screen)) {
      watch.log?.(`confianza: el CLI ya espera input (a los ${state.waited} ms): dejo de mirar`)
      state.onDialog = false
      return state.accepted
    }
    const step = state.accepted
      ? await onMcpOnly(screen, watch)
      : await onScreen(screen, watch, state)
    if (step === 'refused') return false
    if (step === 'accepted') {
      if (!watch.rejectProjectMcp) return true
      state.accepted = true
    }
    return undefined
  } catch {
    return state.accepted
  }
}

/** Ya aceptada la confianza: sólo queda negarse si el CLI pregunta por un MCP del repo. */
async function onMcpOnly(screen: string, watch: TrustWatch): Promise<'refused' | 'watching'> {
  if (!isProjectMcpDialog(screen)) return 'watching'
  const reason =
    'el CLI pide aprobar un servidor MCP del .mcp.json del repo y este host no los acepta (rejectProjectMcp): no lo acepté'
  watch.log?.('confianza: el CLI pide aprobar un MCP del repo (rejectProjectMcp): cierro la sesión')
  await watch.refuse?.(reason)
  return 'refused'
}

/** Qué hacer con lo que muestra el panel ahora: aceptar, negarse, o seguir mirando (tras bajar
 *  de "No" a "Yes", si hacía falta). */
async function onScreen(
  screen: string,
  watch: TrustWatch,
  state: DownState,
): Promise<'accepted' | 'refused' | 'watching'> {
  if (watch.rejectProjectMcp && (await onMcpOnly(screen, watch)) === 'refused') return 'refused'
  const onYes = isTrustDialog(screen)
  const onNo = isTrustDialogOnNo(screen)
  noteDialog(onYes, onNo, watch, state)
  if (!onYes && !onNo) return 'watching'
  if (watch.expectedPath !== undefined && !isDialogFor(screen, watch.expectedPath)) {
    await refuseOtherFolder(screen, watch.expectedPath, watch)
    return 'refused'
  }
  if (onYes) {
    if (!yesSettled(watch, state)) return 'watching'
    await watch.confirm()
    watch.log?.(`confianza: Enter con "Yes" marcado (${state.downs} ↓ antes)`)
    return 'accepted'
  }
  await downFromNo(screen, watch, state)
  return 'watching'
}

/** Lo que muestra esta captura: si está el diálogo (y lo loguea la primera vez) y cuántas
 *  seguidas van con "Yes" marcado. */
function noteDialog(onYes: boolean, onNo: boolean, watch: TrustWatch, state: DownState): void {
  if (!state.onDialog && (onYes || onNo)) {
    const mark = onYes ? 'Yes' : 'No'
    watch.log?.(
      `confianza: el CLI muestra el diálogo con "${mark}" marcado (a los ${state.waited} ms)`,
    )
  }
  state.onDialog = onYes || onNo
  state.yesStreak = onYes ? state.yesStreak + 1 : 0
}

/** Un diálogo por otra carpeta (o que no dice cuál). El motivo de la corrida nombra las dos
 *  carpetas; el log, ninguna. */
async function refuseOtherFolder(
  screen: string,
  expectedPath: string | string[],
  watch: TrustWatch,
): Promise<void> {
  const shown = dialogPath(screen)
  const expected = [expectedPath].flat()[0]
  const what = shown === undefined ? 'no muestra la carpeta' : 'es por otra carpeta'
  watch.log?.(`confianza: el diálogo ${what}: cierro la sesión`)
  await watch.refuse?.(
    `el diálogo de confianza del CLI pregunta por ${shown ?? 'una carpeta que no muestra'} y no por el worktree de la corrida (${expected}): no lo acepté`,
  )
}

/** Si el Enter puede salir: sin ↓ mandadas, ya; después de alguna, con "Yes" en dos capturas
 *  seguidas y `downRetryMs` desde la última ↓ (una que llegó tarde ya se procesó). */
function yesSettled(watch: TrustWatch, state: DownState): boolean {
  if (state.downs === 0) return true
  const retryMs = watch.downRetryMs ?? 1_000
  return state.yesStreak >= 2 && state.waited - (state.lastDownAt ?? 0) >= retryMs
}

/** Con "No" marcado en ESTA captura, ↓. Después de una se espera a que el panel la redibuje: otra
 *  sobre la misma pantalla podría dar la vuelta al menú. Pero si en `downRetryMs` no cambió nada,
 *  la ↓ se perdió (llegó antes de que el CLI leyera el teclado) y se repite. */
async function downFromNo(screen: string, watch: TrustWatch, state: DownState): Promise<void> {
  if (!watch.down || state.downs >= MAX_DOWNS) return
  const redrawn = screen !== state.lastDown
  const retryMs = watch.downRetryMs ?? 1_000
  const stale = state.lastDownAt !== undefined && state.waited - state.lastDownAt >= retryMs
  if (!redrawn && !stale) return
  await watch.down()
  state.downs++
  state.lastDown = screen
  state.lastDownAt = state.waited
  const lost = redrawn ? '' : ', la anterior no se redibujó'
  watch.log?.(`confianza: ↓ con "No" marcado (${state.downs}/${MAX_DOWNS}${lost})`)
}
