// The shop's database on its own computer: schema files are applied once each and written
// down; a newer program applies only what is new, all or nothing, after keeping a safety copy.
// Here the database is kept in a folder on disk (under Node), which stands in for the
// browser's storage: closing and opening it again is a real restart.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { readBackupLabel } from '../src/lib/backupFile'
import { readConfig } from '../src/lib/config'
import { checksum, EngineError, openEngine, programFiles, type SqlFile } from '../src/lib/local/engine'
import { openLocalShop, rescueBackup } from '../src/lib/local/shop'
import { memoryVault } from '../src/lib/local/vault'

const dir = mkdtempSync(join(tmpdir(), 'hri-engine-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const config = readConfig({ mode: 'local' })
const v1 = programFiles()
const more: SqlFile = { name: '20270101000000_more.sql', sql: `create table hri.extra_notes (id serial primary key, note text not null); insert into hri.extra_notes (note) values ('bonjour');` }
const v2 = [...v1.filter((f) => !f.repeatable || f.name === 'local_auth_shim.sql'), more, ...v1.filter((f) => f.repeatable && f.name !== 'local_auth_shim.sql')]

describe('the program’s own schema files', () => {
  it('start with the sign-in stand-in, then the shared migrations in order, then the local-only files', () => {
    expect(v1[0].name).toBe('local_auth_shim.sql')
    const shared = v1.filter((f) => !f.repeatable).map((f) => f.name)
    expect(shared.length).toBeGreaterThanOrEqual(8)
    expect(shared).toEqual([...shared].sort())
    expect(v1.slice(-6).map((f) => f.name)).toEqual(['local_100_shop.sql', 'local_110_keys.sql', 'local_120_setup.sql', 'local_130_server.sql', 'local_140_tills.sql', 'local_150_live.sql'])
    expect(v1[v1.length - 1].repeatable).toBe(true)
    expect(checksum('a')).not.toBe(checksum('b'))
  })
})

describe('a database kept on the computer', () => {
  let org = ''
  const vault = memoryVault()

  it('gets every schema file once, and finds its shop again after a restart', async () => {
    const shop = await openLocalShop(config, { dataDir: dir, vault })
    expect(shop.org).toBeNull()
    const ledger = await shop.db.query<{ name: string }>('select name from hri_local.migrations order by name')
    expect(ledger.rows.map((r) => r.name).sort()).toEqual(v1.map((f) => f.name).sort())
    org = (await shop.createShop({ name: 'Épicerie Al Baraka', city: 'Salé', phone: '0537 00 00 00', owner: 'Hassan', pin: '1234' })).org_id
    await shop.close()

    const again = await openEngine({ dataDir: dir })
    expect(again.fresh).toBe(false)
    expect(again.applied).toEqual([])                         // nothing is applied twice
    const found = await again.db.query<{ id: string }>('select id from hri.organizations')
    expect(found.rows.map((r) => r.id)).toEqual([org])
    await again.db.close()
  })

  it('lets a newer program apply only the new file, after a safety copy was kept', async () => {
    const shop = await openLocalShop(config, { dataDir: dir, vault, files: v2 })
    expect(shop.org).toBe(org)
    const notes = await shop.db.query<{ note: string }>('select note from hri.extra_notes')
    expect(notes.rows).toEqual([{ note: 'bonjour' }])
    const ledger = await shop.db.query<{ n: number }>(`select count(*)::int as n from hri_local.migrations where name = $1`, [more.name])
    expect(ledger.rows[0].n).toBe(1)
    const kept = await shop.safetyCopy('upgrade')
    expect(kept).not.toBeNull()
    expect(readBackupLabel(kept!.text).shop.name).toBe('Épicerie Al Baraka')
    await shop.close()
  })

  it('leaves the data as it was when an upgrade fails, says which file failed, and still hands the data out', async () => {
    const good: SqlFile = { name: '20270201000000_good.sql', sql: 'create table hri.half_done (id integer);' }
    const bad: SqlFile = { name: '20270202000000_bad.sql', sql: 'create table hri.never (id integer); select 1 / 0;' }
    let failure: EngineError | null = null
    try {
      await openEngine({ dataDir: dir, files: [...v2, good, bad] })
    } catch (e) {
      failure = e as EngineError
    }
    expect(failure).toBeInstanceOf(EngineError)
    expect(failure!.problem).toBe('upgrade_failed')
    expect(failure!.file).toBe(bad.name)
    const db = failure!.db
    // All or nothing: the good file that came before the bad one was undone too.
    const tables = await db.query<{ n: number }>(`select count(*)::int as n from pg_tables where schemaname = 'hri' and tablename in ('half_done', 'never')`)
    expect(tables.rows[0].n).toBe(0)
    const ledger = await db.query<{ n: number }>(`select count(*)::int as n from hri_local.migrations where name in ($1, $2)`, [good.name, bad.name])
    expect(ledger.rows[0].n).toBe(0)
    expect((await db.query<{ id: string }>('select id from hri.organizations')).rows[0].id).toBe(org)
    const rescue = await rescueBackup(db)
    const label = readBackupLabel(rescue.text)
    expect(label.shop.org_id).toBe(org)
    expect(label.migrations).toContain(more.name)
    await db.close()
  })

  it('runs a local-only file again when its text changed, and nothing else', async () => {
    const changed = v2.map((f) => f.name === 'local_100_shop.sql' ? { ...f, sql: `${f.sql}\ncreate or replace function hri_local.hello() returns text language sql as $$ select 'salam' $$;` } : f)
    const e = await openEngine({ dataDir: dir, files: changed })
    expect(e.applied).toEqual(['local_100_shop.sql'])
    expect((await e.db.query<{ r: string }>('select hri_local.hello() as r')).rows[0].r).toBe('salam')
    await e.db.close()
  })

  it('refuses to run on data written by a newer program', async () => {
    let failure: EngineError | null = null
    try {
      await openEngine({ dataDir: dir, files: v1 })              // this program does not know 2027…_more.sql
    } catch (e) {
      failure = e as EngineError
    }
    expect(failure?.problem).toBe('newer_data')
    expect(failure?.file).toBe(more.name)
    await failure!.db.close()
  })
})
