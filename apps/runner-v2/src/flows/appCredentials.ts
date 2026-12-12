import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { GithubAppAccess } from './GithubAppAccess.js'

/**
 * La GitHub App de la página de config, desde el ambiente. Es otra App que la identidad del runner
 * (`IA_FLOW_GITHUB_APP_*`): ésta la instala cualquiera y sus instalaciones son las organizaciones
 * que configuran flujos. Sin las cuatro variables no hay página de config (`undefined`).
 */
export function githubAppAccessFromEnv(env = process.env): GithubAppAccess | undefined {
  const appId = env.IA_FLOW_APP_ID?.trim()
  const clientId = env.IA_FLOW_APP_CLIENT_ID?.trim()
  const clientSecret = env.IA_FLOW_APP_CLIENT_SECRET?.trim()
  const pemPath = env.IA_FLOW_APP_PRIVATE_KEY_PATH?.trim()
  if (!appId || !clientId || !clientSecret || !pemPath) return undefined
  const privateKey = readFileSync(pemPath.replace(/^~/, homedir()), 'utf-8')
  return new GithubAppAccess({ appId, clientId, clientSecret, privateKey })
}
