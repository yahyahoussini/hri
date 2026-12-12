// @vitest-environment jsdom
//
// Équipe › Journal shows whether the journal's chain of seals is whole, and where it breaks.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getDriver } from '../src/lib/api'
import { api, check, enterAs, mountApp, open, openTab, org, screen, settle, tx, waitFor, watchPage } from './ui_helpers'

watchPage()

type Chain = { ok: boolean; lines: number; broken_id: number | null; broken_at: string | null; last_code: string | null }
let answer: Chain | null = null
let restore: (() => void) | null = null

beforeAll(async () => {
  mountApp()
  await enterAs('owner')
  // The chain's state is decided by the database (tests/harden_journal.test.ts); here the screen is given each state in turn.
  const d = getDriver()! as { rpc: (fn: string, args?: Record<string, unknown>) => Promise<unknown> }
  const real = d.rpc.bind(d)
  d.rpc = (fn, args) => (fn === 'audit_chain' && answer ? Promise.resolve(answer) : real(fn, args))
  restore = () => { d.rpc = real }
}, 180_000)
afterAll(() => restore?.())

const showJournal = async () => {
  await open('dashboard')
  await open('team')
  await openTab(tx('team.tab_journal'))
}

describe('the journal tab', () => {
  it('reads the chain from the database for the owner', async () => {
    const real = await api<Chain>('audit_chain', { p_org: org() })
    expect(typeof real.ok).toBe('boolean')
    process.stdout.write(`[demo] chain ${JSON.stringify(real)}\n`)
    expect(real.lines).toBeGreaterThan(0)
  })

  it('says the journal is intact and gives the code of its end', async () => {
    answer = { ok: true, lines: 42, broken_id: null, broken_at: null, last_code: 'A1B2-C3D4' }
    await showJournal()
    check('team › journal intact')
    await waitFor(() => expect(screen.getByText(tx('guardx.journal_ok'))).toBeTruthy())
    expect(screen.getByText(tx('guardx.journal_code', { code: 'A1B2-C3D4' }))).toBeTruthy()
    expect(screen.queryByText(tx('guardx.journal_broken'))).toBeNull()
  })

  it('names the first line that was touched when the chain is broken', async () => {
    answer = { ok: false, lines: 42, broken_id: 17, broken_at: '2026-12-10T09:30:00Z', last_code: 'FFFF-0000' }
    await showJournal()
    await settle()
    check('team › journal broken')
    await waitFor(() => expect(screen.getByText(tx('guardx.journal_broken'))).toBeTruthy())
    expect(document.body.textContent).toContain('17')
    expect(screen.queryByText(tx('guardx.journal_ok'))).toBeNull()
  })
})
