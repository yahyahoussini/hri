// Ticket and payment ids are made on the device. On a phone that opens the app
// over the shop's Wi-Fi by plain http, crypto.randomUUID does not exist, so the
// second way of making an id must give a proper one too.
import { afterEach, describe, expect, it } from 'vitest'
import { newId } from '../src/lib/api'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const real = crypto.randomUUID

describe('ids made on the device', () => {
  afterEach(() => { (crypto as any).randomUUID = real })

  it('are proper ids where the browser can make them', () => {
    expect(newId()).toMatch(UUID_V4)
  })

  it('are proper and never repeat where the browser cannot (plain http)', () => {
    ;(crypto as any).randomUUID = undefined
    const made = new Set(Array.from({ length: 2000 }, () => newId()))
    expect(made.size).toBe(2000)
    for (const id of made) expect(id).toMatch(UUID_V4)
  })
})
