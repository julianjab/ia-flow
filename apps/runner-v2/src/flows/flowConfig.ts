import type { Catalogs } from '@ia-flow/agent-engine-definitions'
import type { FlowSource } from '@ia-flow/shared'
import type { Definitions } from './loadDefinitions.js'

/** Lo que `/api/flows` necesita de la config de un runner: de qué proyecto sale un flujo, sus
 *  definiciones en disco y con qué se arman. */
export interface FlowConfig {
  /** El proyecto de la config que lee esa fuente. */
  projectOf(source: FlowSource): string | undefined
  /** Un proyecto como fuente de un flujo: su board, sus repos y su carpeta. */
  project(id: string): { source: FlowSource; repos: string[]; dir: string } | undefined
  /** Sus agentes y pipelines como están; tira si no se leen. */
  definitions(project: string): Definitions
  /** Un archivo de la config, tal cual. */
  raw(path: string): string
}

/** El runner en el que se carga un flujo: su config y sus catálogos. */
export interface FlowRunner {
  config: FlowConfig
  catalogs: Catalogs
}
