// Demo records: suppliers' invoices, payments and cheques given.
// Played in the order they happened, each step then moved back to its own day, so every supplier's
// account reads in order: an old debt from the paper book, an overdue invoice, one paid, one due this week,
// one due later, goods sent back, and a cheque given to cash in ten days.
import type { SeedCtx } from './index'

export async function seedBuy(ctx: SeedCtx): Promise<void> {
  const { org, gerant, owner, q, depot, products: p, suppliers, dateIn, newId } = ctx

  /** Moves what the step just wrote to that day of the shop, at the given hour. */
  const step = async (daysAgo: number, hour: number, play: () => Promise<unknown>) => {
    const [{ t0 }] = await q<{ t0: string }>('select clock_timestamp()::text as t0')
    await play()
    const at = `((date_trunc('day', now() at time zone o.timezone) - make_interval(days => $2) + make_interval(hours => $3)) at time zone o.timezone)`
    for (const table of ['purchases', 'supplier_ledger', 'stock_movements', 'supplier_payments', 'supplier_returns', 'supplier_allocations', 'cheques', 'supplier_credits', 'deposit_moves', 'stock_lots'])
      await q(`update hri.${table} x set created_at = ${at} from hri.organizations o where o.id = x.org_id and x.org_id = $1 and x.created_at >= $4::timestamptz`, [org, daysAgo, hour, t0])
  }
  const receive = (payload: Record<string, unknown>) =>
    gerant('receive_purchase', { p_org: org, p_purchase: { client_uuid: newId(), warehouse_id: depot, ...payload } })
  const cost = (i: number) => Math.round(p[i].cost * 100) / 100

  // The delivery the demo opened with becomes a month old: part paid, and late.
  await q(`
    update hri.purchases x set doc_date = $2::date, due_date = $3::date,
           created_at = (date_trunc('day', now() at time zone o.timezone) - interval '32 days' + interval '11 hours') at time zone o.timezone
      from hri.organizations o where o.id = x.org_id and x.org_id = $1 and x.doc_no = 'BL-2041'`, [org, dateIn(-32), dateIn(-17)])
  const bl = `select id, created_at, doc_date from hri.purchases where org_id = $1 and doc_no = 'BL-2041'`
  await q(`update hri.supplier_ledger l set created_at = p.created_at from (${bl}) p where l.ref_id = p.id`, [org])
  await q(`update hri.stock_movements m set created_at = p.created_at from (${bl}) p where m.ref_id = p.id`, [org])
  await q(`update hri.supplier_payments sp set created_at = p.created_at, paid_on = p.doc_date from (${bl}) p where sp.purchase_id = p.id`, [org])
  await q(`update hri.supplier_allocations a set created_at = p.created_at from (${bl}) p where a.purchase_id = p.id`, [org])

  // A supplier taken over from the paper book, with what the shop already owed.
  let huilerie = ''
  await step(30, 9, async () => {
    huilerie = (await owner('upsert_supplier', { p_org: org, p_supplier: {
      name: 'Huilerie Sebou', phone: '0535 62 14 70', city: 'Fès', ice: '002145789000034', note: 'Livre le jeudi', opening_balance: 4200 } })).id
  })

  // Oil and flour, paid in full by transfer.
  await step(20, 10, () => receive({ supplier_id: huilerie, doc_no: 'F-5502', doc_date: dateIn(-20), due_date: dateIn(-20),
    lines: [{ product_id: p[2].id, qty: 60, unit_cost: cost(2) }, { product_id: p[4].id, qty: 80, unit_cost: cost(4) }],
    payment: { amount: Math.round((60 * cost(2) + 80 * cost(4)) * 100) / 100, method: 'transfer' } }))

  // Atlas, at fifteen days: due this week. A few damaged packets went back two days later.
  // The milk came "144 + 12 gratuit", and the milk and the semolina carry their expiry dates (two lots to watch).
  let atlas = ''
  await step(12, 10, async () => {
    atlas = (await receive({ supplier_id: suppliers.atlas, doc_no: 'BL-88213', doc_date: dateIn(-12), due_date: dateIn(3),
      lines: [{ product_id: p[8].id, qty: 144, unit_cost: cost(8), free_qty: 12, expiry_date: dateIn(9) }, { product_id: p[9].id, qty: 240, unit_cost: cost(9) },
              { product_id: p[6].id, qty: 48, unit_cost: cost(6), expiry_date: dateIn(24) }] })).id
  })
  await step(10, 16, () => gerant('return_to_supplier', { p_org: org, p_return: {
    client_uuid: newId(), purchase_id: atlas, settle: 'debt', reason: 'Paquets abîmés à la livraison', lines: [{ product_id: p[9].id, qty: 12 }] } }))

  // The wholesaler again, at thirty days, with a little paid in cash on delivery.
  await step(6, 11, () => receive({ supplier_id: suppliers.central, doc_no: 'FA-2026-1240', doc_date: dateIn(-6), due_date: dateIn(24),
    lines: [{ product_id: p[0].id, qty: 120, unit_cost: cost(0) }, { product_id: p[3].id, qty: 60, unit_cost: cost(3) }, { product_id: p[10].id, qty: 50, unit_cost: cost(10) }],
    payment: { amount: 500, method: 'cash' } }))

  // A cheque given to the wholesaler for the late invoice, to cash in ten days.
  await step(3, 17, () => gerant('pay_supplier', { p_org: org, p_payment: {
    client_uuid: newId(), supplier_id: suppliers.central, amount: 1500, method: 'cheque', note: 'Acompte sur BL-2041',
    cheque: { number: '0081452', bank: 'BMCE Bank of Africa', due_date: dateIn(10) } } }))

  // The oil mill's year-end rebate, kept to be used at the next payment.
  await step(2, 15, () => gerant('add_supplier_credit', { p_org: org, p_credit: {
    client_uuid: newId(), supplier_id: huilerie, amount: 350, reason: 'rebate', doc_no: 'AV-2026-07', note: 'Remise de fin d’année', apply: 'keep' } }))

  // Crates of soft drinks: the shop owes the wholesaler 12 casiers, the snack holds 5 of the shop's.
  const casier = (await gerant('upsert_deposit_item', { p_org: org, p_item: { name: 'Casier', unit_value: 30 } })).id
  await gerant('upsert_deposit_item', { p_org: org, p_item: { name: 'Bouteille de gaz', unit_value: 150 } })
  const deposit = (m: Record<string, unknown>) => gerant('record_deposit', { p_org: org, p_move: { client_uuid: newId(), item_id: casier, ...m } })
  await step(9, 10, () => deposit({ supplier_id: suppliers.central, direction: 'in', qty: 15 }))
  await step(6, 11, () => deposit({ supplier_id: suppliers.central, direction: 'out', qty: 3 }))
  await step(4, 12, () => deposit({ customer_id: ctx.customers.snack, direction: 'out', qty: 5, note: 'Avec la commande de boissons' }))
}
