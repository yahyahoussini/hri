// The back office's routine work, straight on its database: the shop program's address and the seller's
// business, his offers and message templates; a new client with its reference, language and devices;
// finding the client of an activation request; what is due today; receipts. Each with the three roles.
import { beforeAll, describe, expect, it } from 'vitest'
import { fromB64u } from '../src/lib/licence'
import { activationLink, fill, inviteLink, parseRequest, shopLink } from '../backoffice/src/lib/links'
import { addClient, freshBo, refused, type Bo } from '../backoffice/testing/helpers'

const ALL = ['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup']

describe('settings: the shop address, the business, the offers, the messages', () => {
  let bo: Bo
  beforeAll(async () => { bo = await freshBo('2027-01-15') })

  it('keeps the shop program address cleaned, and refuses what is not an address', async () => {
    const r = await bo.as(bo.owner, 'bo_setup_save', { p_setup: { shop_url: '  https://caisse.hri.example/app/#x ' } })
    expect(r.shop_url).toBe('https://caisse.hri.example/app')
    await refused(bo.as(bo.owner, 'bo_setup_save', { p_setup: { shop_url: 'javascript:alert(1)' } }), 'bo_url_wrong')
    await refused(bo.as(bo.owner, 'bo_setup_save', { p_setup: { shop_url: 'https://a b' } }), 'bo_url_wrong')
    expect((await bo.as(bo.owner, 'bo_me')).shop_url).toBe('https://caisse.hri.example/app')
    // the rest is left as it was when only one thing is given
    await bo.as(bo.owner, 'bo_setup_save', { p_setup: { biz_name: 'Atlas Logiciels SARL', biz_ice: '001234567000089' } })
    const me = await bo.as(bo.owner, 'bo_me')
    expect(me).toMatchObject({ shop_url: 'https://caisse.hri.example/app', biz: { name: 'Atlas Logiciels SARL', ice: '001234567000089' }, sign_idle_minutes: 5, due_days: 7 })
    await refused(bo.as(bo.owner, 'bo_setup_save', { p_setup: { biz_ice: 'ABC' } }), 'bo_ice_wrong')
    await refused(bo.as(bo.owner, 'bo_setup_save', { p_setup: { sign_idle_minutes: 0 } }), 'bo_number_wrong')
    await bo.as(bo.owner, 'bo_setup_save', { p_setup: { sign_idle_minutes: 12, due_days: 10, trial_warn_days: 0, backup_days: 45 } })
    expect(await bo.as(bo.sales, 'bo_me')).toMatchObject({ sign_idle_minutes: 12, due_days: 10, trial_warn_days: 0, backup_days: 45 })
  })

  it('leaves the settings to the owner', async () => {
    for (const who of [bo.sales, bo.support]) {
      await refused(bo.as(who, 'bo_setup_save', { p_setup: { shop_url: 'https://x.example' } }), 'bo_not_allowed')
      await refused(bo.as(who, 'bo_offer_save', { p_offer: { name: 'Pirate', kind: 'monthly', price: 1 } }), 'bo_not_allowed')
      await refused(bo.as(who, 'bo_templates_save', { p_templates: {} }), 'bo_not_allowed')
    }
  })

  it('keeps the seller\'s offers, read by whoever sets contracts', async () => {
    const m = await bo.as(bo.owner, 'bo_offer_save', { p_offer: { name: 'Mensuel complet', kind: 'monthly', price: 300, tills: 1, grace_days: 7, modules: ALL } })
    expect(m).toMatchObject({ name: 'Mensuel complet', kind: 'monthly', price: 300, modules: ALL, is_active: true })
    const t = await bo.as(bo.owner, 'bo_offer_save', { p_offer: { name: 'Essai', kind: 'trial', price: 99, modules: ['credit', 'nonsense'] } }).catch((e) => e)
    expect(t.code).toBe('bo_part_unknown')
    const trial = await bo.as(bo.owner, 'bo_offer_save', { p_offer: { name: 'Essai 14 jours', kind: 'trial', price: 99, modules: ['stock', 'credit'] } })
    expect(trial).toMatchObject({ price: 0, modules: ['credit', 'stock'] })
    await refused(bo.as(bo.owner, 'bo_offer_save', { p_offer: { name: 'X', kind: 'monthly', price: 1 } }), 'bo_name_needed')
    await refused(bo.as(bo.owner, 'bo_offer_save', { p_offer: { name: 'Faux', kind: 'weekly', price: 1 } }), 'bo_kind_wrong')
    expect((await bo.as(bo.sales, 'bo_offers')).offers.map((o: any) => o.name)).toEqual(['Essai 14 jours', 'Mensuel complet'])
    await refused(bo.as(bo.support, 'bo_offers'), 'bo_not_allowed')
    await bo.as(bo.owner, 'bo_offer_remove', { p_id: trial.id })
    expect((await bo.as(bo.owner, 'bo_offers')).offers.filter((o: any) => o.is_active).map((o: any) => o.name)).toEqual(['Mensuel complet'])
    const lines = await bo.sql(`select action from platform.journal where action like 'offer.%' order by id`)
    expect(lines.map((l: any) => l.action)).toEqual(['offer.saved', 'offer.saved', 'offer.removed'])
  })

  it('keeps the seller\'s own message texts, per language, and only those it knows', async () => {
    const r = await bo.as(bo.owner, 'bo_templates_save', { p_templates: { invite: { fr: 'Bonjour {owner} : {link}', ar: '  ' }, backup: {} } })
    expect(r.templates).toEqual({ invite: { fr: 'Bonjour {owner} : {link}' } })
    expect((await bo.as(bo.support, 'bo_me')).templates).toEqual({ invite: { fr: 'Bonjour {owner} : {link}' } })
    await refused(bo.as(bo.owner, 'bo_templates_save', { p_templates: { spam: { fr: 'x' } } }), 'bo_template_wrong')
    await refused(bo.as(bo.owner, 'bo_templates_save', { p_templates: { invite: { de: 'x' } } }), 'bo_template_wrong')
    await refused(bo.as(bo.owner, 'bo_templates_save', { p_templates: { invite: { fr: 'x'.repeat(2001) } } }), 'bo_template_wrong')
  })
})


describe('a new client: his reference, language and devices', () => {
  let bo: Bo
  beforeAll(async () => { bo = await freshBo('2027-01-15') })

  it('gives every client a short reference, his language and the devices of his shop', async () => {
    const offer = await bo.as(bo.owner, 'bo_offer_save', { p_offer: { name: 'Annuel', kind: 'yearly', price: 2400, tills: 2, grace_days: 10, modules: ALL } })
    const r = await bo.as(bo.sales, 'bo_client_save', {
      p_client: { shop_name: 'Hanout Al Baraka', whatsapp: '0612345678', city: 'Fès', lang: 'ar', offer_id: offer.id,
        equipment: { printer: { width: 58, link: 'serial' }, drawer: true, scanner: 1, extra: 'x' } },
      p_contract: { kind: 'yearly', price: 2200, grace_days: 10, tills: 2, modules: ALL },
    })
    expect(r.ref).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
    const f = await bo.as(bo.owner, 'bo_client', { p_id: r.id })
    expect(f.client).toMatchObject({ ref: r.ref, lang: 'ar', kind: 'yearly', price: 2200, tills: 2, offer_id: offer.id,
      equipment: { printer: { width: 58, link: 'serial' }, drawer: true, scanner: true, card: false } })
    // the search finds him by his reference
    expect((await bo.as(bo.support, 'bo_clients', { p_filter: { q: r.ref.toLowerCase() } })).clients.map((c: any) => c.id)).toEqual([r.id])
    // a change of details keeps language and devices when they are not given
    await bo.as(bo.support, 'bo_client_save', { p_client: { id: r.id, shop_name: 'Hanout Al Baraka 2' } })
    expect((await bo.as(bo.owner, 'bo_client', { p_id: r.id })).client).toMatchObject({ lang: 'ar', equipment: { drawer: true }, ref: r.ref })
    await refused(bo.as(bo.owner, 'bo_client_save', { p_client: { shop_name: 'Mauvais', lang: 'de' } }), 'bo_lang_wrong')
    await refused(bo.as(bo.owner, 'bo_client_save', { p_client: { shop_name: 'Mauvais', equipment: { printer: { width: 72, link: 'usb' } } } }), 'bo_devices_wrong')
    // support makes a client but sets no contract
    await refused(bo.as(bo.support, 'bo_client_save', { p_client: { shop_name: 'Sans contrat' }, p_contract: { kind: 'monthly', price: 1 } }), 'bo_not_allowed')
    const sup = await bo.as(bo.support, 'bo_client_save', { p_client: { shop_name: 'Essai simple', lang: 'en' } })
    expect((await bo.as(bo.owner, 'bo_client', { p_id: sup.id })).client).toMatchObject({ kind: 'trial', lang: 'en' })
  })

  it('keeps the trace of a message sent, for every role', async () => {
    const id = await addClient(bo, 'Superette Najah')
    for (const who of [bo.owner, bo.sales, bo.support]) await bo.as(who, 'bo_message_sent', { p_client: id, p_kind: 'invite', p_how: 'whatsapp' })
    await refused(bo.as(bo.owner, 'bo_message_sent', { p_client: id, p_kind: 'spam', p_how: 'whatsapp' }), 'bo_template_wrong')
    await refused(bo.as(bo.owner, 'bo_message_sent', { p_client: id, p_kind: 'invite', p_how: 'pigeon' }), 'bo_method_wrong')
    const j = (await bo.as(bo.owner, 'bo_client', { p_id: id })).journal
    expect(j.filter((l: any) => l.action === 'message.sent')).toHaveLength(3)
  })
})

describe('the links and the request, as the shop program and the back office agree', () => {
  it('builds the invitation link with the JSON the shop reads', () => {
    const link = inviteLink('https://caisse.hri.example/', { v: 1, ref: 'K7M2QX', lang: 'ar', shop: { name: 'Hanout Nour', city: '', phone: '0612345678' },
      devices: { printer: { width: 80, link: 'usb' }, drawer: true, scanner: true, card: false } })
    expect(link.startsWith('https://caisse.hri.example/#invite=')).toBe(true)
    const body = JSON.parse(new TextDecoder().decode(fromB64u(link.split('#invite=')[1])))
    expect(body).toEqual({ v: 1, ref: 'K7M2QX', lang: 'ar', shop: { name: 'Hanout Nour', phone: '0612345678' },
      devices: { printer: { width: 80, link: 'usb' }, drawer: true, scanner: true, card: false } })
    expect(shopLink('file:///C:/hri/index.html', 'code=X')).toBe('file:///C:/hri/index.html#code=X')
    expect(activationLink('https://caisse.hri.example', 'HRI1.abc')).toBe('https://caisse.hri.example/#code=HRI1.abc')
  })

  it('reads the request line, or the computer code alone', () => {
    expect(parseRequest('Bonjour,\nMerci d\'activer mon magasin.\nHRI-REQ:K7M2QX:abcd-2345\nHassan')).toEqual({ ref: 'K7M2QX', code: 'ABCD-2345' })
    expect(parseRequest('HRI-REQ:-:WXYZ6789')).toEqual({ ref: null, code: 'WXYZ-6789' })
    expect(parseRequest('  wxyz-6789 ')).toEqual({ ref: null, code: 'WXYZ-6789' })
    expect(parseRequest('bonjour')).toBeNull()
    expect(fill('Bonjour {owner}, {inconnu} {link}', { owner: 'Hassan', link: '' })).toBe('Bonjour Hassan, {inconnu}')
  })
})

describe('activation: the request finds its client', () => {
  let bo: Bo
  let ref = ''
  let id = ''
  beforeAll(async () => {
    bo = await freshBo('2027-01-15')
    const r = await bo.as(bo.owner, 'bo_client_save', { p_client: { shop_name: 'Épicerie Ouarzazate', whatsapp: '0661000000' },
      p_contract: { kind: 'monthly', price: 300, started_on: '2027-01-10', grace_days: 7, tills: 1, modules: ALL } })
    ref = r.ref
    id = r.id
  })

  it('finds the client by the reference, and writes it in the journal', async () => {
    const f = await bo.as(bo.owner, 'bo_activation_find', { p_ref: ref, p_code: 'abcd2345' })
    expect(f).toMatchObject({ code: 'ABCD-2345', device_known: false, client: { id, ref, shop_name: 'Épicerie Ouarzazate', tills: 1 } })
    const j = await bo.sql(`select action, data from platform.journal where action = 'activation.asked'`)
    expect(j).toHaveLength(1)
    expect(j[0].data).toMatchObject({ code: 'ABCD-2345', ref })
  })

  it('refuses a wrong reference, a reference of another client, or a code that finds nobody', async () => {
    await refused(bo.as(bo.owner, 'bo_activation_find', { p_ref: 'ZZZZZZ', p_code: 'ABCD2345' }), 'bo_ref_unknown')
    const other = await addClient(bo, 'Autre magasin')
    await refused(bo.as(bo.owner, 'bo_activation_find', { p_ref: ref, p_code: 'ABCD2345', p_client: other }), 'bo_ref_other_client')
    await refused(bo.as(bo.owner, 'bo_activation_find', { p_ref: null, p_code: 'ABCD2345' }), 'bo_ref_needed')
    await refused(bo.as(bo.owner, 'bo_activation_find', { p_ref: ref, p_code: 'ABC' }), 'bo_device_code_wrong')
    // from the client's file, the code alone is enough; once the computer is on the file, it finds the client alone
    expect((await bo.as(bo.owner, 'bo_activation_find', { p_ref: null, p_code: 'ABCD-2345', p_client: id })).client.id).toBe(id)
    await bo.as(bo.owner, 'bo_device_save', { p_client: id, p_code: 'ABCD-2345' })
    expect(await bo.as(bo.owner, 'bo_activation_find', { p_ref: null, p_code: 'abcd 2345' })).toMatchObject({ device_known: true, client: { id } })
  })

  it('leaves activation to the owner, who alone signs', async () => {
    for (const who of [bo.sales, bo.support]) await refused(bo.as(who, 'bo_activation_find', { p_ref: ref, p_code: 'ABCD2345' }), 'bo_not_allowed')
  })
})

describe('what is due today, prepared', () => {
  let bo: Bo
  const ids: Record<string, string> = {}
  beforeAll(async () => {
    bo = await freshBo('2027-03-10')
    const month = { kind: 'monthly', price: 300, grace_days: 7, tills: 1, modules: ALL }
    ids.paid = await addClient(bo, 'Payé', { ...month, started_on: '2027-02-14' }, { whatsapp: '0600000001', lang: 'ar' })
    await bo.as(bo.owner, 'bo_payment_record', { p_client: ids.paid, p_payment: { id: '00000000-0000-4000-8000-0000000000a1', amount: 600 } })
    ids.unpaid = await addClient(bo, 'Pas payé', { ...month, started_on: '2027-02-15', grace_days: 30 })
    ids.trial = await addClient(bo, 'Essai', { kind: 'trial', price: 0, started_on: '2027-02-28', paid_until: '2027-03-12', tills: 1, modules: ALL })
    ids.ended = await addClient(bo, 'Fini', { ...month, started_on: '2027-01-01', paid_until: '2027-03-01', grace_days: 5 })
    await bo.as(bo.owner, 'bo_payment_record', { p_client: ids.ended, p_payment: { id: '00000000-0000-4000-8000-0000000000a2', amount: 600 } })
    ids.late = await addClient(bo, 'En retard', { ...month, started_on: '2026-12-01', paid_until: '2027-04-30', grace_days: 3 })
    ids.quiet = await addClient(bo, 'Tranquille', { kind: 'yearly', price: 2400, started_on: '2027-03-01', grace_days: 7, tills: 1, modules: ALL })
    await bo.as(bo.owner, 'bo_payment_record', { p_client: ids.quiet, p_payment: { id: '00000000-0000-4000-8000-0000000000a3', amount: 2400 } })
    await bo.as(bo.owner, 'bo_offer_save', { p_offer: { name: 'Mensuel', kind: 'monthly', price: 300, modules: ALL } })
  })
  // "to_make" is every running client without a code yet: checked on its own below
  const kinds = (d: any, id: string) => d.items.filter((i: any) => i.client.id === id && i.kind !== 'to_make').map((i: any) => i.kind).sort()

  it('lists each client with what settles it: renew what is paid, remind, offer, chase', async () => {
    const d = await bo.as(bo.owner, 'bo_due')
    expect(kinds(d, ids.paid)).toEqual(['renew_paid'])
    expect(kinds(d, ids.unpaid)).toEqual(['ending'])
    expect(kinds(d, ids.trial)).toEqual(['trial'])
    expect(kinds(d, ids.ended)).toEqual(['grace'])
    expect(kinds(d, ids.late)).toEqual(['backup', 'late'])
    expect(kinds(d, ids.quiet)).toEqual([])
    expect(d.items.filter((i: any) => i.kind === 'to_make').map((i: any) => i.client.licence_status)).toEqual(['none', 'none', 'none', 'none'])
    const trial = d.items.find((i: any) => i.kind === 'trial')
    expect(trial.offer).toMatchObject({ name: 'Mensuel', price: 300 })
    expect(d.items.find((i: any) => i.kind === 'late').tone).toBe('firm')
    expect(d.items.find((i: any) => i.kind === 'renew_paid').client).toMatchObject({ credit: 300, lang: 'ar' })
    expect(d.flags).toMatchObject({ export_due: true, no_url: true, publish_list: false })
  })

  it('follows the windows set in the settings', async () => {
    await bo.as(bo.owner, 'bo_setup_save', { p_setup: { due_days: 3, trial_warn_days: 1, backup_days: 120 } })
    try {
      const d = await bo.as(bo.owner, 'bo_due')
      expect(kinds(d, ids.unpaid)).toEqual([])
      expect(kinds(d, ids.trial)).toEqual([])
      expect(kinds(d, ids.late)).toEqual(['late'])
      expect(d.windows).toEqual({ due_days: 3, trial_warn_days: 1, backup_days: 120 })
    } finally {
      await bo.as(bo.owner, 'bo_setup_save', { p_setup: { due_days: 7, trial_warn_days: 3, backup_days: 30 } })
    }
  })

  it('marks what was already sent today, and leaves the renewal done once renewed', async () => {
    await bo.as(bo.sales, 'bo_message_sent', { p_client: ids.trial, p_kind: 'trial', p_how: 'whatsapp' })
    let d = await bo.as(bo.owner, 'bo_due')
    expect(d.items.find((i: any) => i.kind === 'trial')).toMatchObject({ done_today: true, last_sent: '2027-03-10' })
    expect(d.items.find((i: any) => i.kind === 'ending').done_today).toBe(false)
    await bo.as(bo.owner, 'bo_renew', { p_client: ids.paid, p_periods: 1 })
    d = await bo.as(bo.owner, 'bo_due')
    expect(d.items.filter((i: any) => i.client.id === ids.paid).map((i: any) => i.kind)).toEqual(['to_make'])
  })

  it('shows money only to who may see it, and nothing about codes to support', async () => {
    const sales = await bo.as(bo.sales, 'bo_due')
    expect(sales.items.map((i: any) => i.kind)).toContain('late')
    expect(sales.flags.export_due).toBe(false)
    const support = await bo.as(bo.support, 'bo_due')
    expect([...new Set(support.items.map((i: any) => i.kind))].sort()).toEqual(['backup', 'trial'])
    for (const i of support.items) expect(i.client.price).toBeUndefined()
    expect(support.flags).toMatchObject({ export_due: false, publish_list: false, last_export_at: null })
  })
})

describe('receipts', () => {
  let bo: Bo
  let id = ''
  beforeAll(async () => {
    bo = await freshBo('2027-03-10')
    await bo.as(bo.owner, 'bo_setup_save', { p_setup: { biz_name: 'Atlas Logiciels SARL', biz_ice: '001234567000089', biz_address: '12 rue Allal, Fès', biz_phone: '0535000000' } })
    id = await addClient(bo, 'Hanout Nour', { kind: 'monthly', price: 300, started_on: '2027-03-01', grace_days: 7, tills: 1, modules: ALL }, { lang: 'ar', ice: '002222222000011' })
  })

  it('numbers the receipts in order, never skipping one, even when one is voided', async () => {
    const nos: string[] = []
    for (let i = 1; i <= 3; i++) {
      const r = await bo.as(i === 2 ? bo.sales : bo.owner, 'bo_payment_record', { p_client: id, p_payment: { id: `00000000-0000-4000-8000-00000000c00${i}`, amount: 100 } })
      nos.push(r.receipt_no)
      if (i === 1) await bo.as(bo.owner, 'bo_payment_void', { p_id: '00000000-0000-4000-8000-00000000c001', p_reason: 'erreur de saisie' })
    }
    expect(nos).toEqual(['R-2027-00001', 'R-2027-00002', 'R-2027-00003'])
    // the same payment sent twice keeps its first number
    const again = await bo.as(bo.owner, 'bo_payment_record', { p_client: id, p_payment: { id: '00000000-0000-4000-8000-00000000c003', amount: 100 } })
    expect(again).toMatchObject({ receipt_no: 'R-2027-00003', again: true })
  })

  it('gives the receipt with the seller\'s business and the client, to who records payments', async () => {
    for (const who of [bo.owner, bo.sales]) {
      const r = await bo.as(who, 'bo_receipt', { p_id: '00000000-0000-4000-8000-00000000c002' })
      expect(r).toMatchObject({
        payment: { receipt_no: 'R-2027-00002', amount: 100, method: 'cash', voided: false, made_by: 'Commerciale' },
        client: { shop_name: 'Hanout Nour', lang: 'ar', ice: '002222222000011' },
        biz: { name: 'Atlas Logiciels SARL', ice: '001234567000089', address: '12 rue Allal, Fès', phone: '0535000000' },
      })
    }
    expect((await bo.as(bo.owner, 'bo_receipt', { p_id: '00000000-0000-4000-8000-00000000c001' })).payment).toMatchObject({ voided: true, void_reason: 'erreur de saisie' })
    await refused(bo.as(bo.support, 'bo_receipt', { p_id: '00000000-0000-4000-8000-00000000c002' }), 'bo_not_allowed')
    await refused(bo.as(bo.owner, 'bo_receipt', { p_id: '00000000-0000-4000-8000-00000000cfff' }), 'bo_not_found')
  })

  it('lets a payment on a subscription renew the periods it covers, with no second charge', async () => {
    // 300 owed for March, 200 paid so far (one voided): 400 more pays March and April
    await bo.as(bo.owner, 'bo_payment_record', { p_client: id, p_payment: { id: '00000000-0000-4000-8000-00000000c004', amount: 400 } })
    let c = (await bo.as(bo.owner, 'bo_client', { p_id: id })).client
    expect(c).toMatchObject({ owed: 0, credit: 300, paid_until: '2027-04-01' })
    await bo.as(bo.sales, 'bo_renew', { p_client: id, p_periods: 1 })
    c = (await bo.as(bo.owner, 'bo_client', { p_id: id })).client
    expect(c).toMatchObject({ owed: 0, credit: 0, paid_until: '2027-05-01' })
  })
})
