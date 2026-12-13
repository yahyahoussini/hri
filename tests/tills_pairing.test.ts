// The secret of a shop's devices: the pairing code, the exchange that turns it into a key the server never
// holds, and the sealed letters.
import { describe, expect, it } from 'vitest'
import { finishExchange, GROUP, modPow, newSecret, readCode, seal, showCode, startExchange, unseal, exportKey, importKey } from '../src/lib/pairing'

/** Miller-Rabin with fixed bases: enough to catch a mistyped digit in the group's prime. */
function probablyPrime(n: bigint): boolean {
  let d = n - 1n, r = 0
  while ((d & 1n) === 0n) { d >>= 1n; r++ }
  for (const a of [2n, 3n, 5n, 7n, 11n]) {
    let x = modPow(a, d, n)
    if (x === 1n || x === n - 1n) continue
    let ok = false
    for (let i = 1; i < r; i++) { x = (x * x) % n; if (x === n - 1n) { ok = true; break } }
    if (!ok) return false
  }
  return true
}

describe('the pairing code', () => {
  it('is ten digits read aloud in pairs, and is read back from what a person types', () => {
    const s = newSecret()
    expect(s).toMatch(/^\d{6}$/)
    expect(showCode('4821', '730155')).toBe('48 21 73 01 55')
    expect(readCode('48 21 73 01 55')).toEqual({ slot: '4821', secret: '730155' })
    expect(readCode('4821-730155')).toEqual({ slot: '4821', secret: '730155' })
    expect(readCode('٤٨٢١٧٣٠١٥٥')).toEqual({ slot: '4821', secret: '730155' })
    expect(readCode('48 21 73 01 5')).toBeNull()
    expect(readCode('48 21 73 01 5x')).toBeNull()
  })

  it('makes every digit equally likely (no digit is never drawn)', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 60; i++) for (const d of newSecret()) seen.add(d)
    expect(seen.size).toBe(10)
  })
})

describe('the exchange', () => {
  it('runs in a group whose prime and half are both prime, 2 being a square', () => {
    expect(GROUP.P.toString(2)).toHaveLength(2048)
    expect(probablyPrime(GROUP.P)).toBe(true)
    expect(probablyPrime(GROUP.Q)).toBe(true)
    expect(modPow(GROUP.G, GROUP.Q, GROUP.P)).toBe(1n)
  })

  it('gives both devices the same key when the six digits are the same, and the server sees neither', async () => {
    const secret = '730155'
    const main = await startExchange(secret, 'main')
    const dev = await startExchange(secret, 'device')
    const k1 = await finishExchange(main, dev.msg, '4821')
    const k2 = await finishExchange(dev, main.msg, '4821')
    expect(await exportKey(k1)).toBe(await exportKey(k2))
    // what travels: two numbers, neither of which holds the digits or the key
    for (const m of [main.msg, dev.msg]) {
      expect(m).toMatch(/^[0-9a-f]{512}$/)
      expect(m).not.toContain(secret)
    }
    const letter = await seal(k1, { hello: 'Caisse 2', n: 3 }, 'dev-1', 'up')
    expect(await unseal(k2, letter, 'dev-1', 'up')).toEqual({ hello: 'Caisse 2', n: 3 })
  })

  it('gives different keys for a wrong code or another pairing, so the first letter does not open', async () => {
    const main = await startExchange('730155', 'main')
    const dev = await startExchange('730156', 'device')
    const k1 = await finishExchange(main, dev.msg, '4821')
    const k2 = await finishExchange(dev, main.msg, '4821')
    expect(await exportKey(k1)).not.toBe(await exportKey(k2))
    const letter = await seal(k2, { hello: 1 }, 'dev-1', 'pair')
    await expect(unseal(k1, letter, 'dev-1', 'pair')).rejects.toThrow('pair_unreadable')

    const dev2 = await startExchange('730155', 'device')
    const a = await finishExchange(main, dev2.msg, '4821'), b = await finishExchange(dev2, main.msg, '9999')
    expect(await exportKey(a)).not.toBe(await exportKey(b))
  })

  it('refuses a number that is not of the group (a server trying a small number)', async () => {
    const main = await startExchange('730155', 'main')
    await expect(finishExchange(main, '00'.repeat(255) + '01', '4821')).rejects.toThrow('pair_bad_message')
    await expect(finishExchange(main, (GROUP.P - 1n).toString(16).padStart(512, '0'), '4821')).rejects.toThrow('pair_bad_message')
    await expect(finishExchange(main, 'zz', '4821')).rejects.toThrow('pair_bad_message')
  })
})

describe('letters', () => {
  it('are sealed, squeezed when long, and bound to their device and direction', async () => {
    const key = await importKey(new Uint8Array(new ArrayBuffer(32)).fill(7))
    const big = { products: Array.from({ length: 300 }, (_, i) => ({ id: i, name: `Sucre ${i}`, price: 8.5 })) }
    const text = await seal(key, big, 'dev-1', 'down')
    expect(text).toMatch(/^(z1|p1)\./)
    expect(text).not.toContain('Sucre')
    expect(text.length).toBeLessThan(JSON.stringify(big).length)
    expect(await unseal(key, text, 'dev-1', 'down')).toEqual(big)
    await expect(unseal(key, text, 'dev-2', 'down')).rejects.toThrow('pair_unreadable')
    await expect(unseal(key, text, 'dev-1', 'up')).rejects.toThrow('pair_unreadable')
    const touched = text.slice(0, -3) + (text.endsWith('A') ? 'BBB' : 'AAA')
    await expect(unseal(key, touched, 'dev-1', 'down')).rejects.toThrow('pair_unreadable')
    await expect(unseal(key, 'not a letter', 'dev-1', 'down')).rejects.toThrow('pair_unreadable')
  })
})
