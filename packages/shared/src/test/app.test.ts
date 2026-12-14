import { describe, expect, it } from 'bun:test'
import {
  AppInfoSchema,
  AppRunnerRegistrationRequestSchema,
  AppRunnerRegistrationSchema,
} from '../app.js'

describe('the own runner contract (B7)', () => {
  it('info may declare the installation an own runner serves', () => {
    expect(
      AppInfoSchema.parse({ client_id: null, login_available: false, serves_installation: 42 }),
    ).toMatchObject({ serves_installation: 42 })
    expect(AppInfoSchema.parse({ client_id: null, login_available: false })).not.toHaveProperty(
      'serves_installation',
    )
  })

  it('a registration takes only a URL, and answers the secret once', () => {
    expect(
      AppRunnerRegistrationRequestSchema.safeParse({ url: 'https://own.example.test' }).success,
    ).toBe(true)
    expect(AppRunnerRegistrationRequestSchema.safeParse({ url: 'nope' }).success).toBe(false)
    expect(
      AppRunnerRegistrationRequestSchema.safeParse({ url: 'https://own.example.test', secret: 'x' })
        .success,
    ).toBe(false)
    expect(
      AppRunnerRegistrationSchema.parse({
        installation_id: 42,
        url: 'https://own.example.test',
        secret: 'abc',
        rotated: false,
      }),
    ).toMatchObject({ secret: 'abc' })
  })
})
