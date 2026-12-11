/// <reference types="vite/client" />

type ImportMetaEnv = {
  /** mac-pulse, de donde sale el portapapeles de la Mac (features/mac-clipboard). */
  readonly VITE_MAC_PULSE_URL?: string
  /** `1`: el build es la página de config de la GitHub App (GitHub Pages), no la bandeja. */
  readonly VITE_CONFIG_APP?: string
  /** El backend de la App (`/api/app/*`), p. ej. `https://ia-flow-api.julianjab.link`. */
  readonly VITE_APP_API?: string
  /** El client id de la App, para el login con GitHub. */
  readonly VITE_APP_CLIENT_ID?: string
  /** El slug de la App (`github.com/apps/<slug>`). */
  readonly VITE_APP_SLUG?: string
  /** `1`: se ven los flujos (`/flujos`). Apagado, la web de config abre en los eventos. */
  readonly VITE_FLOWS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'

  const component: DefineComponent<{}, {}, any>
  export default component
}
