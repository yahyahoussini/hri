// Ten invented shops, to see the back office full before the first real client.
// Every name is made up; every code is signed with the public demonstration key,
// so none of them opens a real shop program set up with the seller's own key.
import { addPeriod, signLicence, today, type Licence, type LicenceKind, type Part } from '../../../src/lib/licence'
import { DEMO_PRIVATE_JWK, DEMO_PUBLIC_KEY } from '../../../src/lib/licenceDemoKey'

const ALL: Part[] = ['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup']

const shift = (day: string, days: number): string => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

interface Shop {
  shop_name: string; owner_name: string; phone: string; city: string; address: string; ice: string; notes?: string
  kind: LicenceKind; price: number; tills: number; grace_days: number; modules: Part[]
  /** Last paid day, counted from today (negative = already passed). Lifetime: the day it was sold. */
  end: number
  /** How many periods were bought so far (subscriptions). */
  periods: number
  /** How many of them were paid. */
  paid: number
  device?: string
  consent?: boolean
  sent?: string | null
  stopped?: string
  lost?: number
  service?: number
}

const SHOPS: Shop[] = [
  { shop_name: 'Épicerie Al Baraka', owner_name: 'Hassan El Idrissi', phone: '0661 20 30 41', city: 'Casablanca', address: '12 rue des Orangers, Maârif', ice: '001234567000011',
    kind: 'monthly', price: 300, tills: 1, grace_days: 7, modules: ALL, end: 12, periods: 8, paid: 8, device: 'K7MP-2QXA', consent: true, sent: 'whatsapp' },
  { shop_name: 'Superette Yasmine', owner_name: 'Khadija Bennani', phone: '0662 44 51 18', city: 'Rabat', address: '5 avenue des Palmiers, Agdal', ice: '001234567000012',
    kind: 'yearly', price: 2800, tills: 2, grace_days: 10, modules: ['credit', 'stock', 'purchases', 'reports', 'backup'], end: 212, periods: 1, paid: 1, sent: 'email' },
  { shop_name: 'Alimentation Atlas', owner_name: 'Brahim Ait Lahcen', phone: '0670 15 77 02', city: 'Marrakech', address: '48 derb El Hajra, Médina', ice: '001234567000013',
    kind: 'lifetime', price: 6500, tills: 1, grace_days: 0, modules: ALL, end: -300, periods: 1, paid: 1, device: 'T4WN-9HBC', sent: 'print', service: 65, consent: true,
    notes: 'A payé en deux fois. Demande une formation pour son fils.' },
  { shop_name: 'Hanout Essalam', owner_name: 'Mustapha Ouazzani', phone: '0655 90 12 36', city: 'Fès', address: '3 rue Talaa Kebira', ice: '001234567000014',
    kind: 'monthly', price: 250, tills: 1, grace_days: 7, modules: ['credit', 'stock', 'backup'], end: -4, periods: 3, paid: 3, sent: 'whatsapp' },
  { shop_name: 'Mini Market Nour', owner_name: 'Samira Tazi', phone: '0663 08 64 27', city: 'Tanger', address: '21 boulevard de la Plage', ice: '001234567000015',
    kind: 'monthly', price: 350, tills: 2, grace_days: 7, modules: ALL, end: 17, periods: 4, paid: 3, sent: 'whatsapp' },
  { shop_name: 'Bazar Al Amal', owner_name: 'Youssef Chraibi', phone: '0668 33 21 90', city: 'Agadir', address: '7 souk El Had', ice: '001234567000016',
    kind: 'trial', price: 0, tills: 1, grace_days: 0, modules: ALL, end: 3, periods: 0, paid: 0 },
  { shop_name: 'Épicerie Zitoun', owner_name: 'Fatima Zahra Alaoui', phone: '0654 71 09 55', city: 'Meknès', address: '16 rue de la Zitoune', ice: '001234567000017',
    kind: 'trial', price: 0, tills: 1, grace_days: 0, modules: ALL, end: -6, periods: 0, paid: 0, notes: 'Intéressée par le crédit clients. À rappeler.' },
  { shop_name: 'Grossiste Anfa', owner_name: 'Abdelkader Berrada', phone: '0661 99 40 13', city: 'Casablanca', address: '102 route de Médiouna, Derb Omar', ice: '001234567000018',
    kind: 'yearly', price: 4200, tills: 3, grace_days: 10, modules: ALL, end: 21, periods: 1, paid: 1, device: 'B3RD-6VYE', consent: true, sent: 'email' },
  { shop_name: 'Librairie Ibn Sina', owner_name: 'Nadia Lamrani', phone: '0672 56 18 74', city: 'Oujda', address: '9 boulevard Mohammed V', ice: '001234567000019',
    kind: 'monthly', price: 200, tills: 1, grace_days: 7, modules: ['credit', 'stock'], end: 9, periods: 5, paid: 3, sent: 'whatsapp', stopped: 'unpaid' },
  { shop_name: 'Droguerie Tafraout', owner_name: 'Omar Amzil', phone: '0667 02 85 61', city: 'Kénitra', address: '30 avenue Hassan II', ice: '001234567000020',
    kind: 'monthly', price: 250, tills: 1, grace_days: 7, modules: ['credit', 'stock', 'charges'], end: -58, periods: 3, paid: 3, sent: 'whatsapp', lost: 50 },
]

export const DEMO_SHOP_COUNT = SHOPS.length

/** The whole set, with dates counted from the given day, ready for bo_demo_load. */
export async function buildDemoSet(day = today()): Promise<{ public_key: string; clients: Array<Record<string, unknown>> }> {
  const clients: Array<Record<string, unknown>> = []
  let n = 0
  for (const s of SHOPS) {
    const slug = s.shop_name.normalize('NFKD').replace(/[^A-Za-z ]/g, '').toLowerCase().trim().replace(/\s+/g, '.')
    const end = shift(day, s.end)
    const sub = s.kind === 'monthly' || s.kind === 'yearly'
    const back = (count: number) => addPeriod(end, s.kind as 'monthly' | 'yearly', -count)
    const started = sub ? back(s.periods) : s.kind === 'lifetime' ? end : shift(end, -14)
    const paid_until = s.kind === 'lifetime' ? null : end
    const charges: Array<Record<string, unknown>> = []
    const payments: Array<Record<string, unknown>> = []
    if (sub) {
      for (let i = 0; i < s.periods; i++) {
        const from = i === 0 ? started : shift(back(s.periods - i), 1)
        const to = back(s.periods - i - 1)
        const asked = i === 0 ? started : shift(from, -3)
        charges.push({ kind: i === 0 ? 'first' : 'period', charged_on: asked, amount: s.price, period_from: from, period_to: to })
        if (i < s.paid) payments.push({ paid_on: asked, amount: s.price, method: i % 3 === 0 ? 'transfer' : 'cash', period_from: from, period_to: to })
      }
    } else if (s.kind === 'lifetime') {
      charges.push({ kind: 'lifetime', charged_on: started, amount: s.price, period_from: started })
      payments.push({ paid_on: started, amount: 4000, method: 'cheque' })
      payments.push({ paid_on: shift(started, 30), amount: s.price - 4000, method: 'transfer' })
    }
    const licences: Array<Record<string, unknown>> = []
    if (s.kind !== 'trial') {
      n += 1
      const licence: Licence = {
        v: 1, id: `L-D${String(n).padStart(6, '0')}`, client: s.shop_name, kind: s.kind,
        issued: sub ? String(charges[charges.length - 1].charged_on) : started,
        until: paid_until, grace: s.grace_days, tills: s.tills, modules: ALL.filter((p) => s.modules.includes(p)),
        device: s.device ?? null, service_until: s.kind === 'lifetime' && s.service !== undefined ? shift(day, s.service) : null,
      }
      const code = await signLicence(licence, DEMO_PRIVATE_JWK)
      licences.push({ ...licence, reason: s.periods > 1 ? 'renew' : 'new', code, sent_how: s.sent ?? null, stopped_reason: s.stopped ?? null })
    }
    clients.push({
      shop_name: s.shop_name, owner_name: s.owner_name, phone: s.phone, whatsapp: s.phone, email: `${slug}@hri.example`,
      city: s.city, address: s.address, ice: s.ice, notes: s.notes ?? null,
      kind: s.kind, price: s.price, started_on: started, paid_until, grace_days: s.grace_days, tills: s.tills,
      service_until: s.kind === 'lifetime' && s.service !== undefined ? shift(day, s.service) : null, modules: ALL.filter((p) => s.modules.includes(p)),
      consent_on: s.consent ? shift(started, 2) : null, consent_how: s.consent ? 'Accord donné par WhatsApp' : null,
      lost_on: s.lost !== undefined ? shift(day, -s.lost) : null, lost_reason: s.lost !== undefined ? 'A fermé son magasin' : null,
      devices: s.device ? [{ code: s.device, name: 'Caisse 1' }] : [],
      charges, payments, licences,
    })
  }
  return { public_key: DEMO_PUBLIC_KEY, clients }
}
