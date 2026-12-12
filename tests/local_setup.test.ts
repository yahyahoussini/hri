// Setting a shop up in a few clicks: the invitation link, the activation request line, the WhatsApp number,
// and what an invitation leaves with the shop (first start, or a computer that already has its shop).
import { describe, expect, it } from 'vitest'
import { readConfig } from '../src/lib/config'
import { inviteText, readInvite, requestLine, sendToSeller, sendWay, waNumber } from '../src/lib/local/setup'
import { openLocalShop } from '../src/lib/local/shop'
import { memoryVault } from '../src/lib/local/vault'

const full = {
  ref: 'atlas01', lang: 'ar',
  shop: { name: 'Épicerie Atlas', city: 'Agadir', phone: '0528 00 00 00', ice: '001 234 567 000 089' },
  seller: { name: 'HRI Distribution', phone: '0522 11 22 33', whatsapp: '0661 23 45 67', email: 'ventes@hri.example' },
  devices: { printer: { width: 80, link: 'usb' }, drawer: true, scanner: true, card: false, laser: 'yes' },
  extra: 'ignored',
}

describe('the invitation link', () => {
  it('reads every field, cleans them, and ignores what it does not know', () => {
    const inv = readInvite(inviteText(full))!
    expect(inv.ref).toBe('ATLAS01')
    expect(inv.lang).toBe('ar')
    expect(inv.shop).toEqual({ name: 'Épicerie Atlas', city: 'Agadir', phone: '0528 00 00 00', ice: '001234567000089' })
    expect(inv.seller.whatsapp).toBe('0661 23 45 67')
    expect(inv.devices).toEqual({ printer: { width: 80, link: 'usb' }, drawer: true, scanner: true, card: false })
  })

  it('takes a link with only the version, and refuses a broken one', () => {
    expect(readInvite(inviteText({}))).toMatchObject({ ref: null, lang: null, shop: { name: '' }, devices: null })
    expect(readInvite('not-base64!!')).toBeNull()
    expect(readInvite(inviteText({ v: 2 }))).toBeNull()
    expect(readInvite(inviteText({ ref: 'x', lang: 'de', devices: { printer: { width: 100 } } }))).toMatchObject({ ref: null, lang: null, devices: null })
  })
})

describe('the activation request', () => {
  it('carries the reference (or a dash) and this computer’s code on one line', () => {
    expect(requestLine('ATLAS01', 'K7M2-9QX4')).toBe('HRI-REQ:ATLAS01:K7M2-9QX4')
    expect(requestLine(null, 'K7M2-9QX4')).toBe('HRI-REQ:-:K7M2-9QX4')
  })

  it('goes by WhatsApp to a Moroccan number, else by e-mail, else is copied', async () => {
    expect(waNumber('0661 23 45 67')).toBe('212661234567')
    expect(waNumber('+212 661-23-45-67')).toBe('212661234567')
    expect(waNumber('00212661234567')).toBe('212661234567')
    const opened: string[] = []
    const open = (u: string) => { opened.push(u) }
    const seller = { name: 'HRI', phone: '', whatsapp: '0661234567', email: 'ventes@hri.example' }
    expect(await sendToSeller(seller, 'Sujet', 'Bonjour\nHRI-REQ:-:ABCD', open)).toBe('whatsapp')
    expect(opened[0]).toBe('https://wa.me/212661234567?text=Bonjour%0AHRI-REQ%3A-%3AABCD')
    expect(await sendToSeller({ ...seller, whatsapp: '' }, 'Sujet', 'Bonjour', open)).toBe('email')
    expect(opened[1]).toBe('mailto:ventes@hri.example?subject=Sujet&body=Bonjour')
    expect(sendWay({ name: 'HRI', phone: '', whatsapp: '', email: '' })).toBe('copy')
    expect(sendWay(null)).toBe('copy')
  })
})

describe('what an invitation leaves with the shop', () => {
  it('at the first start: reference, seller, ICE and language', async () => {
    const shop = await openLocalShop(readConfig({ mode: 'local', storage: 'memory' }), { dataDir: undefined, vault: memoryVault() })
    const inv = readInvite(inviteText(full))!
    await shop.createShop({ name: inv.shop.name, city: inv.shop.city, phone: inv.shop.phone, owner: 'Youssef', pin: '1234', ice: inv.shop.ice, lang: inv.lang, ref: inv.ref, seller: inv.seller })
    const o = (await shop.db.query<{ ice: string; default_lang: string }>('select ice, default_lang from hri.organizations')).rows[0]
    expect(o).toEqual({ ice: '001234567000089', default_lang: 'ar' })
    expect(shop.setup.client_ref).toBe('ATLAS01')
    expect(shop.seller).toEqual(inv.seller)
    await shop.close()
  })

  it('on a computer that already has its shop: adds only what is missing, and the settings file’s seller wins', async () => {
    const config = readConfig({ mode: 'local', storage: 'memory', seller: { name: 'Vendeur du fichier', phone: '0522 99 99 99' } })
    const shop = await openLocalShop(config, { dataDir: undefined, vault: memoryVault() })
    await shop.createShop({ name: 'Hri Nord', city: 'Tanger', phone: '', owner: 'Amine', pin: '1234' })
    expect(shop.setup).toEqual({ client_ref: null, seller: null })
    const inv = readInvite(inviteText({ ref: 'NORD22', shop: { name: 'Autre nom' }, seller: { name: 'HRI Distribution', whatsapp: '0661234567' } }))!
    expect(shop.inviteAdds(inv)).toBe(true)
    expect(await shop.keepInvite(inv)).toEqual(['ref', 'seller'])
    expect(shop.setup.client_ref).toBe('NORD22')
    expect((await shop.db.query<{ name: string }>('select name from hri.organizations')).rows[0].name).toBe('Hri Nord')
    expect(shop.seller?.name).toBe('Vendeur du fichier')                 // the settings file wins
    // A second invitation changes nothing any more.
    const other = readInvite(inviteText({ ref: 'AUTRE1', seller: { name: 'Quelqu’un d’autre', phone: '0600000000' } }))!
    expect(shop.inviteAdds(other)).toBe(false)
    expect(await shop.keepInvite(other)).toEqual([])
    expect(shop.setup.client_ref).toBe('NORD22')
    expect(shop.setup.seller?.name).toBe('HRI Distribution')
    await shop.close()
  })
})
