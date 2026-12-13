// The demo shop's records for the parts beyond the till. Each part of the program
// adds its own made-up records here, after the week of selling has been played.
//
// Rules for a part's seed:
//   · go through the API, as the owner, the gérant or a caissier (ctx.owner, ctx.gerant…), like the app does;
//   · use ctx.q (raw SQL as the database owner) only to move a record's date into the past;
//   · leave what the till's week built as it is (see tests/demo_seed.test.ts): no new customer debt, no new
//     received cheque, no till opened or closed, the washing powder stays the one product out of stock.
import type { PGlite } from '@electric-sql/pglite'
import type { Call, DemoUser } from '../demoSeed'
import { seedBuy } from './buy'
import { seedMoney } from './money'
import { seedStock } from './stock'
import { seedTill } from './till'
import { seedCredit } from './credit'
import { seedSteer } from './steer'
import { seedOffers } from './offers'
import { seedReorder } from './reorder'
import { seedPromo } from './promo'

export interface SeedCtx {
  db: PGlite
  /** Raw SQL as the database owner. */
  q: <T = any>(text: string, params?: unknown[]) => Promise<T[]>
  org: string
  /** The shop floor's stock room, the depot, and the one till. */
  shop: string
  depot: string
  till: string
  owner: Call
  gerant: Call
  youssef: Call
  khadija: Call
  users: DemoUser[]
  /** In the order of the demo's product list: [0] Sucre pain 2 kg … [17] Pois chiches (vrac). */
  products: Array<{ id: string; name: string; cost: number; prices: Record<string, number>; weight: boolean }>
  /** amal, anfa, atlas, brahim, snack, naima */
  customers: Record<string, string>
  /** central = Grossiste Central Derb Omar, atlas = Distribution Atlas */
  suppliers: { central: string; atlas: string }
  /** A date n days from today (negative = in the past), as YYYY-MM-DD. */
  dateIn: (days: number) => string
  newId: () => string
}

export type SeedPart = (ctx: SeedCtx) => Promise<void>

/** Played in this order: buying first, the reports last, so they can count everything before them. */
export const SEED_PARTS: SeedPart[] = [seedBuy, seedMoney, seedStock, seedTill, seedCredit, seedOffers, seedReorder, seedPromo, seedSteer]
