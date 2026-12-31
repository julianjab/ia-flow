/**
 * La API HTTP del runner (apps/runner-v2/README.md, «La bandeja…»): lo que lee pulse-iaflow y las
 * acciones que firma con el login de Julián. Valida cada respuesta con el contrato de
 * `@ia-flow/shared`, como la web. `fetchImpl` es inyectable: los tests hablan con un runner falso.
 */
import {
  type EpicDetail,
  EpicDetailSchema,
  type EventLogEntry,
  EventLogEntrySchema,
  type ExplainResult,
  ExplainResultSchema,
  type Inbox,
  InboxSchema,
  type RunnerInfo,
  RunnerInfoSchema,
  type TaskActionResult,
  TaskActionResultSchema,
  type TaskDetail,
  TaskDetailSchema,
  type Tasks,
  TasksSchema,
} from '@ia-flow/shared'

/** Lo que se usa de un schema de Zod (sin atarse a su versión). */
type Schema<T> = {
  safeParse(
    v: unknown,
  ): { success: true; data: T } | { success: false; error: { issues: { message: string }[] } }
}

export class RunnerError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}

export type RunnerClientOptions = {
  url: string
  token: () => Promise<string>
  fetchImpl?: typeof fetch
  /** El runner rechazó el token (401 que no es un rechazo firmado): quien lo guarda lo olvida. */
  onUnauthorized?: () => void
  timeoutMs?: number
}

const REF = /^([\w.-]+)\/([\w.-]+)#(\d+)$/

/** `owner/repo#n` → `/api/tasks/owner/repo/n`. */
export function taskPath(ref: string): string {
  const m = REF.exec(ref.trim())
  if (!m) throw new RunnerError(`no entiendo «${ref}»: usa owner/repo#123`)
  return `/api/tasks/${m[1]}/${m[2]}/${m[3]}`
}

export class RunnerClient {
  private readonly fetchImpl: typeof fetch

  constructor(private readonly opts: RunnerClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch
  }

  get url(): string {
    return this.opts.url
  }

  async headers(extra: Record<string, string> = {}): Promise<Record<string, string>> {
    return { 'x-ia-flow-token': await this.opts.token(), accept: 'application/json', ...extra }
  }

  private async get<T>(path: string, schema: Schema<T>): Promise<T> {
    const { json } = await this.send('GET', path)
    return parse(schema, json, path)
  }

  private async send(
    method: string,
    path: string,
    body?: unknown,
    extra: Record<string, string> = {},
  ): Promise<{ json: unknown; status: number }> {
    let res: Response
    try {
      res = await this.fetchImpl(`${this.opts.url}${path}`, {
        method,
        headers: await this.headers(
          body === undefined ? extra : { ...extra, 'content-type': 'application/json' },
        ),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000),
      })
    } catch (err) {
      if (err instanceof RunnerError) throw err
      throw new RunnerError(`el runner no responde en ${this.opts.url}: ${(err as Error).message}`)
    }
    const text = await res.text()
    let json: any = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      if (!res.ok) throw new RunnerError(`${method} ${path} → ${res.status}`, res.status)
      throw new RunnerError(`${method} ${path}: la respuesta no es JSON`, res.status)
    }
    // Un rechazo firmado viene como `{ ok: false, message }` con su status: se devuelven los dos.
    const signed = json && typeof json === 'object' && 'ok' in json && 'message' in json
    if (res.status === 401 && !signed) this.opts.onUnauthorized?.()
    if (!res.ok && !signed) {
      const detail = json?.message ?? json?.error ?? text.slice(0, 200)
      throw new RunnerError(`${method} ${path} → ${res.status}: ${detail}`, res.status)
    }
    return { json, status: res.status }
  }

  info(): Promise<RunnerInfo> {
    return this.get('/api/runner', RunnerInfoSchema)
  }

  inbox(): Promise<Inbox> {
    return this.get('/api/inbox', InboxSchema)
  }

  tasks(): Promise<Tasks> {
    return this.get('/api/tasks', TasksSchema)
  }

  task(ref: string): Promise<TaskDetail> {
    return this.get(taskPath(ref), TaskDetailSchema)
  }

  epic(ref: string): Promise<EpicDetail> {
    return this.get(`${taskPath(ref)}/epic`, EpicDetailSchema)
  }

  explain(ref: string): Promise<ExplainResult> {
    return this.get(`/api/explain?ref=${encodeURIComponent(ref)}`, ExplainResultSchema)
  }

  /** Los últimos eventos crudos de GitHub que recibió el runner, del más nuevo. */
  ingress(): Promise<EventLogEntry[]> {
    return this.get('/api/ingress/github/events?limit=200', EventLogEntrySchema.array())
  }

  /** Una acción firmada (`x-github-token`): queda a nombre de quien la pide. Un rechazo trae su `status`. */
  async action(
    ref: string,
    action: string,
    githubToken: string,
    extra: { comment?: string; pr?: number } = {},
  ): Promise<TaskActionResult & { status?: number }> {
    const { json, status } = await this.send(
      'POST',
      `${taskPath(ref)}/actions`,
      { action, ...extra },
      { 'x-github-token': githubToken },
    )
    const result = parse(TaskActionResultSchema, json, 'actions')
    return result.ok ? result : { ...result, status }
  }
}

function parse<T>(schema: Schema<T>, value: unknown, path: string): T {
  const r = schema.safeParse(value)
  if (!r.success)
    throw new RunnerError(`${path}: el runner contestó otra forma (${r.error.issues[0]?.message})`)
  return r.data
}
