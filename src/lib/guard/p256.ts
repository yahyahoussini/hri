// ECDSA P-256 signature check written out in plain JavaScript with BigInt (SEC 1, FIPS 186-4), so that a
// licence code is checked a second time without the browser's WebCrypto. It only checks (public data, no
// secret): nothing here needs to run in constant time. One check takes a few milliseconds.

const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn
const GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n
const GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n

type J = [bigint, bigint, bigint]          // Jacobian X, Y, Z; Z = 0 is the point at infinity
const INF: J = [1n, 1n, 0n]

const md = (a: bigint, m: bigint) => { const r = a % m; return r < 0n ? r + m : r }
const fp = (a: bigint) => md(a, P)

function inv(a: bigint, m: bigint): bigint {
  let [r0, r1] = [md(a, m), m]
  let [s0, s1] = [1n, 0n]
  while (r1 !== 0n) {
    const q = r0 / r1
    ;[r0, r1] = [r1, r0 - q * r1]
    ;[s0, s1] = [s1, s0 - q * s1]
  }
  if (r0 !== 1n) throw new Error('not invertible')
  return md(s0, m)
}

function dbl([x, y, z]: J): J {
  if (z === 0n || y === 0n) return INF
  const delta = fp(z * z), gamma = fp(y * y), beta = fp(x * gamma)
  const alpha = fp(3n * fp((x - delta) * (x + delta)))
  const x3 = fp(alpha * alpha - 8n * beta)
  const z3 = fp((y + z) * (y + z) - gamma - delta)
  const y3 = fp(alpha * (4n * beta - x3) - 8n * fp(gamma * gamma))
  return [x3, y3, z3]
}

function add(p: J, q: J): J {
  if (p[2] === 0n) return q
  if (q[2] === 0n) return p
  const [x1, y1, z1] = p, [x2, y2, z2] = q
  const z1z1 = fp(z1 * z1), z2z2 = fp(z2 * z2)
  const u1 = fp(x1 * z2z2), u2 = fp(x2 * z1z1)
  const s1 = fp(y1 * z2 * z2z2), s2 = fp(y2 * z1 * z1z1)
  if (u1 === u2) return s1 === s2 ? dbl(p) : INF
  const h = fp(u2 - u1), i = fp(4n * h * h), j = fp(h * i), r = fp(2n * (s2 - s1)), v = fp(u1 * i)
  const x3 = fp(r * r - j - 2n * v)
  const y3 = fp(r * (v - x3) - 2n * s1 * j)
  const z3 = fp(((z1 + z2) * (z1 + z2) - z1z1 - z2z2) * h)
  return [x3, y3, z3]
}

const big = (bytes: Uint8Array): bigint => bytes.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n)

/** A raw public key (65 bytes, 0x04 ‖ x ‖ y) that lies on the curve, or null. */
function point(raw: Uint8Array): J | null {
  if (raw.length !== 65 || raw[0] !== 4) return null
  const x = big(raw.subarray(1, 33)), y = big(raw.subarray(33, 65))
  if (x >= P || y >= P) return null
  if (fp(y * y) !== fp(x * x * x - 3n * x + B)) return null
  return [x, y, 1n]
}

/**
 * Checks an ECDSA P-256 signature (r ‖ s, 64 bytes, as WebCrypto gives it) over a SHA-256 digest
 * with a raw public key. Never throws: anything malformed is simply not a good signature.
 */
export function p256Verify(publicKey: Uint8Array, digest: Uint8Array, signature: Uint8Array): boolean {
  try {
    if (signature.length !== 64 || digest.length !== 32) return false
    const q = point(publicKey)
    if (!q) return false
    const r = big(signature.subarray(0, 32)), s = big(signature.subarray(32))
    if (r <= 0n || r >= N || s <= 0n || s >= N) return false
    const e = big(digest)
    const w = inv(s, N)
    const u1 = md(e * w, N), u2 = md(r * w, N)
    // u1·G + u2·Q in one pass (Shamir's trick).
    const g: J = [GX, GY, 1n], gq = add(g, q)
    let acc = INF
    for (let bit = 255; bit >= 0; bit--) {
      acc = dbl(acc)
      const a = (u1 >> BigInt(bit)) & 1n, b = (u2 >> BigInt(bit)) & 1n
      if (a && b) acc = add(acc, gq)
      else if (a) acc = add(acc, g)
      else if (b) acc = add(acc, q)
    }
    if (acc[2] === 0n) return false
    const zi = inv(acc[2], P)
    const x = fp(acc[0] * fp(zi * zi))
    return md(x, N) === r
  } catch {
    return false
  }
}
