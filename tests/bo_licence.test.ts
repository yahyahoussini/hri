// A code made by the back office is the code the shop program takes: signed with the seller's own key
// (kept sealed, opened with the signing passphrase), read by readLicence with that public key, and
// applied by hri.apply_licence on a real shop database. The signed list of stopped licences too.
import { beforeAll, describe, expect, it } from 'vitest'
import { newDeviceCode, readLicence, readStatusList, signLicence, signStatusList, stoppedBy, type Licence } from '../src/lib/licence'
import { addClient, freshBo, refused, type Bo } from '../backoffice/testing/helpers'
import { forgetKey, makeKey, unlockKey, unlockedKey } from '../backoffice/src/lib/signing'
import { DEMO_PUBLIC_KEY } from '../src/lib/licenceDemoKey'
import { freshDb, makeShop, sql, type Shop } from './helpers'

const PASS = 'une phrase assez longue'
let bo: Bo
let shop: Shop
let publicKey: string
let client: string
let device: string

beforeAll(async () => {
  bo = await freshBo('2027-01-15')
  const key = await makeKey(PASS)
  publicKey = key.publicKey
  await bo.as(bo.owner, 'bo_key_save', { p_public_key: publicKey, p_sealed: key.sealed, p_is_demo: false })
  client = await addClient(bo, 'Épicerie Atlas', { kind: 'monthly', price: 250, started_on: '2027-01-10', grace_days: 5, tills: 2, modules: ['credit', 'stock'] })
  device = newDeviceCode()
  await bo.as(bo.owner, 'bo_device_save', { p_client: client, p_code: device, p_name: 'Caisse 1', p_id: null })
  shop = await makeShop(await freshDb(), { openTill: false })
}, 240_000)

/** What the back office does when a code is made: draft, sign with the opened key, file it. */
async function makeCode(jwk: JsonWebKey, dev: string | null = device) {
  const d = await bo.as(bo.sales, 'bo_licence_draft', { p_client: client, p_device: dev })
  const code = await signLicence(d.licence as Licence, jwk)
  const line = await bo.as(bo.sales, 'bo_licence_save', { p_client: client, p_licence: d.licence, p_code: code, p_public_key: d.public_key, p_reason: d.reason })
  return { d, code, line }
}

describe('a licence code from the back office in the shop program', () => {
  it('signs only once the sealed key is opened with the signing passphrase', async () => {
    forgetKey()
    expect(unlockedKey(publicKey)).toBeNull()
    const kept = await bo.as(bo.sales, 'bo_key_get')
    expect(kept).toMatchObject({ public_key: publicKey, is_demo: false })
    await refused(unlockKey(kept.sealed, 'pas la bonne phrase', publicKey), 'bo_wrong_signing_passphrase')
    const jwk = await unlockKey(kept.sealed, PASS, publicKey)
    expect(unlockedKey(publicKey)).toEqual(jwk)
  })

  it('is read by readLicence with the seller key and refused with any other', async () => {
    const { d, code, line } = await makeCode(unlockedKey(publicKey)!)
    expect(code).toMatch(/^HRI1\./)
    expect(line).toMatchObject({ id: d.licence.id, code })
    const read = await readLicence(code, [publicKey])
    expect(read).toMatchObject({ ok: true, key: publicKey })
    if (!read.ok) return
    expect(read.licence).toEqual(d.licence)
    expect(read.licence).toMatchObject({ kind: 'monthly', client: 'Épicerie Atlas', grace: 5, tills: 2, modules: ['credit', 'stock'], device })
    expect(await readLicence(code, [DEMO_PUBLIC_KEY])).toMatchObject({ ok: false, reason: 'signature' })
    // one changed letter breaks the signature
    const [p, body, sig] = code.split('.')
    const flipped = `${p}.${body.slice(0, 10)}${body[10] === 'A' ? 'B' : 'A'}${body.slice(11)}.${sig}`
    expect((await readLicence(flipped, [publicKey])).ok).toBe(false)
  })

  it('is applied by hri.apply_licence: kind, paid-until day, tills and parts', async () => {
    const { code } = await makeCode(unlockedKey(publicKey)!, null)
    const read = await readLicence(code, [publicKey])
    if (!read.ok) throw new Error('code not read')
    await sql(shop.db, 'select hri.apply_licence($1, $2::jsonb) as r', [shop.org, JSON.stringify(read.licence)])
    const m = (await shop.owner('my_context')).memberships[0]
    expect(m.licence).toMatchObject({ kind: 'monthly', max_registers: 2 })
    expect(m.modules).toEqual(['till', 'credit', 'stock'])
    const [org] = await sql(shop.db, 'select licence_id, licence_client, licence_grace_days from hri.organizations where id = $1', [shop.org])
    expect(org).toEqual({ licence_id: read.licence.id, licence_client: 'Épicerie Atlas', licence_grace_days: 5 })
  })

  it('puts a stopped licence on a signed list the shop program reads', async () => {
    const { d } = await makeCode(unlockedKey(publicKey)!)
    await bo.as(bo.owner, 'bo_licence_stop', { p_id: d.licence.id, p_reason: 'unpaid' })
    const draft = await bo.as(bo.owner, 'bo_status_list_draft')
    const body = await signStatusList(draft.list, unlockedKey(publicKey)!)
    await bo.as(bo.owner, 'bo_status_list_save', { p_list: draft.list, p_body: body })
    const read = await readStatusList(body, [publicKey])
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(stoppedBy(read.list, d.licence.id)).toMatchObject({ id: d.licence.id, reason: 'unpaid' })
    expect((await bo.as(bo.owner, 'bo_licences', { p_filter: {} })).status_dirty).toBe(false)
  })
})
