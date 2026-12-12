// The demo: a whole Postgres running inside the browser tab (PGlite), loaded with
// the very same migrations as production and a seeded shop. Nothing leaves the
// device, and a reload starts the demo afresh.
import { PGlite } from '@electric-sql/pglite'
import shim from '../../db/local_auth_shim.sql?raw'
import type { Driver } from './api'
import { callAs } from './pgrpc'
import { seedDemo, type DemoUser } from './demoSeed'

const migrations = import.meta.glob('../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

export interface Demo extends Driver {
  kind: 'demo'
  org: string
  users: DemoUser[]
  userId: string | null
  setUser(id: string | null): void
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

  const demo: Demo = {
    kind: 'demo',
    org: info.org,
    users: info.users,
    userId: null,
    setUser(id) { demo.userId = id },
    rpc(fn, args = {}) {
      const clean: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(args)) if (v !== undefined) clean[k] = v
      return callAs(db, demo.userId, 'authenticated', fn, clean)
    },
  }
  return demo
}
