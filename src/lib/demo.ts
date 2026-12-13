// The demo: a whole Postgres running inside the browser tab (PGlite), loaded with
// the very same migrations as production and a seeded shop. Nothing leaves the
// device, and a reload starts the demo afresh.
import { PGlite } from '@electric-sql/pglite'
import shim from '../../db/local_auth_shim.sql?raw'
import { HriError, type Driver } from './api'
import { newDeviceCode, type Licence } from './licence'
import { callAs } from './pgrpc'
import { demoPictures } from './demoPictures'
import { seedDemo, type DemoUser } from './demoSeed'
import { memoryPictureStore, PictureBook } from './pictures'

const migrations = import.meta.glob('../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

export interface Demo extends Driver {
  kind: 'demo'
  org: string
  users: DemoUser[]
  userId: string | null
  setUser(id: string | null): void
  /** A made-up code for this computer, so that licence codes made for one device can be tried in the demo too. */
  device: string
  /** The licence code applied in this demo, if any (forgotten at reload, like the rest of the demo). */
  licence: { code: string; licence: Licence } | null
  /** The demo products' pictures: drawings, kept in memory like the rest of the demo. */
  pictures: PictureBook
  /** Writes a licence whose code was checked into the demo shop. Only its owner may. */
  applyLicence(code: string, licence: Licence): Promise<void>
}

export type BootStep = 'engine' | 'schema' | 'data'

export async function bootDemo(onStep?: (s: BootStep) => void): Promise<Demo> {
  onStep?.('engine')
  const db = new PGlite()
  await db.waitReady
  onStep?.('schema')
  await db.exec(shim)
  for (const file of Object.keys(migrations).sort()) await db.exec(migrations[file])
  onStep?.('data')
  const info = await seedDemo(db)
  const pictures = new PictureBook(memoryPictureStore())
  const products = (await db.query<{ id: string; name: string }>('select id::text as id, name from hri.products where org_id = $1', [info.org])).rows
  await pictures.replaceAll(demoPictures(products))

  const demo: Demo = {
    kind: 'demo',
    pictures,
    org: info.org,
    users: info.users,
    userId: null,
    setUser(id) { demo.userId = id },
    device: newDeviceCode(),
    licence: null,
    async applyLicence(code, licence) {
      const ctx = await callAs<{ memberships: Array<{ permissions: string[] }> }>(db, demo.userId, 'authenticated', 'my_context')
      if (!ctx.memberships[0]?.permissions.includes('org.manage')) throw new HriError('forbidden', { permission: 'org.manage' })
      await db.query('select hri.apply_licence($1, $2)', [info.org, JSON.stringify(licence)])
      demo.licence = { code, licence }
    },
    rpc(fn, args = {}) {
      const clean: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(args)) if (v !== undefined) clean[k] = v
      return callAs(db, demo.userId, 'authenticated', fn, clean)
    },
  }
  return demo
}
