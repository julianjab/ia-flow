import { describe, expect, it } from 'bun:test'
import { type RepoPromptEntry, repoPromptsText } from './repoPrompts.js'

const catalog: RepoPromptEntry[] = [
  { name: 'api', githubOwner: 'acme', githubRepo: 'api', prompt: 'Corré `make test`.\n' },
  { name: 'web', githubOwner: 'acme', githubRepo: 'web-front', prompt: 'Usá Tailwind.' },
  { name: 'docs', githubOwner: 'acme', githubRepo: 'docs' },
  { name: 'tools', prompt: 'Sin owner ni githubRepo: se reconoce por el nombre.' },
]

describe('repoPromptsText', () => {
  it('arma una sección por repo de la task, con el name del catálogo', () => {
    expect(repoPromptsText(catalog, 'acme', ['api'])).toBe(
      '## Notas del repo `api`\n\nCorré `make test`.',
    )
  })

  it('una task en A no ve las notas de B', () => {
    const text = repoPromptsText(catalog, 'acme', ['api'])
    expect(text).not.toContain('Tailwind')
    expect(text).not.toContain('`web`')
  })

  it('una task con varios repos trae las notas de cada uno, en su orden', () => {
    expect(repoPromptsText(catalog, 'acme', ['web-front', 'api'])).toBe(
      '## Notas del repo `web`\n\nUsá Tailwind.\n\n## Notas del repo `api`\n\nCorré `make test`.',
    )
  })

  it('un repo sin prompt, o fuera del catálogo, no agrega nada', () => {
    expect(repoPromptsText(catalog, 'acme', ['docs'])).toBe('')
    expect(repoPromptsText(catalog, 'acme', ['otro'])).toBe('')
    expect(repoPromptsText(catalog, 'acme', ['docs', 'api'])).toBe(
      '## Notas del repo `api`\n\nCorré `make test`.',
    )
    expect(repoPromptsText(undefined, 'acme', ['api'])).toBe('')
  })

  it('compara owner y repo sin mayúsculas, y el owner tiene que coincidir', () => {
    expect(repoPromptsText(catalog, 'Acme', ['API'])).toContain('make test')
    expect(repoPromptsText(catalog, 'otra-org', ['api'])).toBe('')
  })

  it('un repo del catálogo sin githubRepo se reconoce por su name, con cualquier owner', () => {
    expect(repoPromptsText(catalog, 'quien-sea', ['tools'])).toContain('por el nombre')
  })
})
