// Nothing lost in a power cut. The shop's database lives in the browser's storage (IndexedDB); PGlite
// copies the files it changed there after each statement. A call that changes data must not answer
// before that copy is done: a sale whose ticket is printed must be there after the power comes back.
//
// Under Node there is no IndexedDB, so a small one stands in for it below: enough of the real API for
// the storage layer PGlite uses (Emscripten's IDBFS), keeping only what a finished transaction wrote,
// as a browser does. "The power goes" = take a copy of what the storage holds at that instant and open
// a new database from that copy alone.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readConfig } from '../src/lib/config'
import { flushDb } from '../src/lib/local/engine'
import { callFn } from '../src/lib/pgrpc'
import { openLocalShop, type LocalShop } from '../src/lib/local/shop'
import { memoryVault } from '../src/lib/local/vault'

// ───────── A small IndexedDB ─────────
type Rec = Map<string, unknown>
type Later = (fn: () => void) => void
// setImmediate, not setTimeout: Node's timers wait at least 1 ms each, which a browser's IndexedDB does not.
const later: Later = (fn) => { setImmediate(fn) }

class FakeRequest<T = unknown> {
  result!: T
  error: unknown = null
  transaction: FakeTx | null = null
  onsuccess: ((e: { target: FakeRequest<T> }) => void) | null = null
  onerror: ((e: { target: FakeRequest<T>; preventDefault: () => void }) => void) | null = null
  onupgradeneeded: ((e: { target: FakeRequest<T> }) => void) | null = null
  onblocked: (() => void) | null = null
}

class FakeTx {
  oncomplete: (() => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  onabort: ((e: unknown) => void) | null = null
  private pending = 0
  private writes = new Map<string, unknown | typeof GONE>()
  private done = false
  constructor(private readonly db: FakeDb, private readonly mode: string) { later(() => this.settle()) }
  objectStore(_name: string) { return new FakeStore(this, this.db) }
  run<T>(fn: () => T): FakeRequest<T> {
    const req = new FakeRequest<T>()
    this.pending += 1
    later(() => {
      req.result = fn()
      req.onsuccess?.({ target: req })
      this.pending -= 1
      later(() => this.settle())
    })
    return req
  }
  stage(key: string, value: unknown) { if (this.mode !== 'readwrite') throw new Error('readonly'); this.writes.set(key, value) }
  read(key: string): unknown {
    if (this.writes.has(key)) { const v = this.writes.get(key); return v === GONE ? undefined : v }
    return this.db.data.get(key)
  }
  private settle() {
    if (this.done || this.pending > 0) return
    this.done = true
    for (const [k, v] of this.writes) { if (v === GONE) this.db.data.delete(k); else this.db.data.set(k, v) }
    this.db.factory.bytesWritten += [...this.writes.values()].reduce<number>((n, v) => n + sizeOf(v), 0)
    this.oncomplete?.()
  }
}
const GONE = Symbol('gone')
const sizeOf = (v: unknown) => (v && typeof v === 'object' && 'contents' in v && (v as { contents?: Uint8Array }).contents ? (v as { contents: Uint8Array }).contents.byteLength : 0)

class FakeStore {
  indexNames = { contains: (n: string) => n === 'timestamp' }
  constructor(private readonly tx: FakeTx, private readonly db: FakeDb) {}
  createIndex() { /* one index, always there */ }
  index(_n: string) {
    return {
      openKeyCursor: () => {
        const keys = [...this.db.data.keys()]
        const req = new FakeRequest<unknown>()
        let i = 0
        const step = () => later(() => {
          if (i >= keys.length) { req.result = null; req.onsuccess?.({ target: req }); return }
          const k = keys[i++]
          req.result = { primaryKey: k, key: (this.db.data.get(k) as { timestamp: Date }).timestamp, continue: step }
          req.onsuccess?.({ target: req })
        })
        step()
        return req
      },
    }
  }
  get(key: string) { return this.tx.run(() => structuredClone(this.tx.read(key))) }
  put(value: unknown, key: string) { const copy = structuredClone(value); return this.tx.run(() => { this.tx.stage(key, copy); return key }) }
  delete(key: string) { return this.tx.run(() => { this.tx.stage(key, GONE); return undefined }) }
}

class FakeDb {
  objectStoreNames = { contains: () => this.made }
  made = false
  constructor(readonly factory: FakeIDB, readonly data: Rec) {}
  createObjectStore() { this.made = true; return new FakeStore(new FakeTx(this, 'versionchange'), this) }
  transaction(_names: string[], mode = 'readonly') { return new FakeTx(this, mode) }
  close() { /* nothing to free */ }
}

class FakeIDB {
  bytesWritten = 0
  constructor(readonly dbs = new Map<string, Rec>()) {}
  open(name: string) {
    const req = new FakeRequest<FakeDb>()
    later(() => {
      const isNew = !this.dbs.has(name)
      if (isNew) this.dbs.set(name, new Map())
      const db = new FakeDb(this, this.dbs.get(name)!)
      db.made = !isNew
      req.result = db
      if (isNew) { req.transaction = new FakeTx(db, 'versionchange'); req.onupgradeneeded?.({ target: req }) }
      req.onsuccess?.({ target: req })
    })
    return req
  }
  deleteDatabase(name: string) {
    const req = new FakeRequest<undefined>()
    later(() => { this.dbs.delete(name); req.onsuccess?.({ target: req }) })
    return req
  }
  /** What the storage holds at this instant: the power goes now. */
  powerCut(): FakeIDB {
    return new FakeIDB(new Map([...this.dbs].map(([n, d]) => [n, new Map([...d].map(([k, v]) => [k, structuredClone(v)]))])))
  }
}

const g = globalThis as { indexedDB?: unknown }
const before = g.indexedDB
let idb = new FakeIDB()
beforeAll(() => { g.indexedDB = idb })
afterAll(() => { g.indexedDB = before })

const config = readConfig({ mode: 'local' })

/** Opens the copy taken at the power cut and counts the tickets in it. */
async function ticketsAfterCut(cut: FakeIDB, name: string): Promise<number> {
  g.indexedDB = cut
  try {
    const db = await PGlite.create(`idb://${name}`)
    const n = (await db.query<{ n: number }>('select count(*)::int as n from hri.sales')).rows[0].n
    await db.close()
    return n
  } finally { g.indexedDB = idb }
}

async function setUp(name: string): Promise<{ shop: LocalShop; sell: () => Promise<unknown>; register: string; product: string }> {
  const shop = await openLocalShop(config, { dataDir: `idb://${name}`, vault: memoryVault() })
  const { org_id: org } = await shop.createShop({ name: 'Hri Durable', city: 'Fès', phone: '', owner: 'Hassan', pin: '1234' })
  const ctx = await shop.rpc('my_context')
  const m = ctx.memberships[0]
  const product = (await shop.rpc('upsert_product', { p_org: org, p_product: { name: 'Sucre 1 kg', price_detail: 8, cost_price: 6,
    opening_stock: { warehouse_id: m.warehouses?.[0]?.id ?? (await shop.rpc('list_warehouses', { p_org: org }))[0].id, qty: 1_000_000 } } })).id
  const register = m.registers[0].id
  await shop.rpc('open_cash_session', { p_org: org, p_register: register, p_opening_float: 0 })
  const sell = () => shop.rpc('create_sale', { p_org: org, p_sale: { client_uuid: crypto.randomUUID(), register_id: register,
    lines: [{ product_id: product, qty: 1 }], payments: [{ method: 'cash', amount: 8 }] } })
  return { shop, sell, register, product }
}

describe('a sale survives a power cut', () => {
  it('is in the storage the moment the till is told it is saved', async () => {
    const { shop, sell } = await setUp('cut')
    for (let i = 0; i < 3; i++) {
      await sell()
      const cut = idb.powerCut()                    // the power goes right after the answer
      expect(await ticketsAfterCut(cut, 'cut')).toBe(i + 1)
    }
    await shop.close()
  })

  it('a read does not wait for the storage', async () => {
    const { shop, sell } = await setUp('reads')
    await sell()
    const t0 = performance.now()
    for (let i = 0; i < 5; i++) await shop.rpc('my_context')
    const reads = (performance.now() - t0) / 5
    const t1 = performance.now()
    for (let i = 0; i < 5; i++) await sell()
    const writes = (performance.now() - t1) / 5
    expect(reads).toBeLessThan(writes)
    await shop.close()
  })
})

// What a flush costs as the shop grows (printed; the figures are given in the work report).
describe('the price of waiting for the storage', () => {
  it('at 1 000 and 20 000 tickets', async () => {
    idb = new FakeIDB(); g.indexedDB = idb
    const { shop, register, product } = await setUp('size')
    const org = shop.org!
    const owner = shop.userId!
    const grow = async (to: number) => {
      // Many tickets at once, through the real sale function, inside the database.
      await shop.db.exec(`
        do $$
        declare v_reg uuid; v_prod uuid; i int;
        begin
          perform set_config('request.jwt.claims', json_build_object('sub', '${owner}')::text, true);
          select id into v_reg from hri.registers where org_id = '${org}' limit 1;
          select id into v_prod from hri.products where org_id = '${org}' limit 1;
          for i in 1 .. greatest(${to} - (select count(*) from hri.sales), 0) loop
            perform public.create_sale('${org}', jsonb_build_object('client_uuid', gen_random_uuid(), 'register_id', v_reg,
              'lines', jsonb_build_array(jsonb_build_object('product_id', v_prod, 'qty', 1)),
              'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 8))));
          end loop;
        end $$;`)
      await flushDb(shop.db)
    }
    const measure = async (label: string) => {
      const sale: number[] = [], flush: number[] = [], bytes: number[] = []
      for (let i = 0; i < 5; i++) {
        await flushDb(shop.db)
        const b0 = idb.bytesWritten
        const t0 = performance.now()
        await callFn(shop.db, owner, 'create_sale', { p_org: org, p_sale: { client_uuid: crypto.randomUUID(), register_id: register,
          lines: [{ product_id: product, qty: 1 }], payments: [{ method: 'cash', amount: 8 }] } })
        const t1 = performance.now()
        await flushDb(shop.db)
        sale.push(t1 - t0); flush.push(performance.now() - t1); bytes.push(idb.bytesWritten - b0)
      }
      const t2 = performance.now()
      await flushDb(shop.db)
      const idle = performance.now() - t2
      const ms = (a: number[]) => `${Math.round(Math.min(...a))}–${Math.round(Math.max(...a))} ms`
      process.stdout.write(`[flush] ${label}: sale alone ${ms(sale)}, its flush ${ms(flush)}, ` +
        `${(bytes.reduce((a, b) => a + b, 0) / bytes.length / 1e6).toFixed(1)} MB copied per sale, flush with nothing new ${Math.round(idle)} ms, ` +
        `${[...idb.dbs.values()][0].size} files in storage\n`)
    }
    await grow(1000)
    await measure('1 000 tickets')
    await grow(20000)
    await measure('20 000 tickets')
    await shop.close()
  }, 900_000)
})
