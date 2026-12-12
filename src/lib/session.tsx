// Who is signed in, in which shop, with which role, and what that role may do.
// The screens only use this to decide what to SHOW; the database decides what is ALLOWED.
import { createContext, useContext } from 'react'
import type { Ctx, Membership, Register } from './types'
import type { DemoUser } from './demoSeed'
import type { Mode } from './config'

export interface Session {
  ctx: Ctx
  m: Membership
  org: string
  name: string
  can: (permission: string) => boolean
  /** Is this part of the program on for this shop? (till, credit, stock, purchases, charges, staff, reports, backup) */
  has: (part: string) => boolean
  /** The till this device works on. */
  register: Register | null
  reload: () => Promise<void>
  /** Opens another screen by its menu id (dashboard, till, purchases, …). A screen the reader may not open shows the "no access" page. */
  go: (screen: string) => void
  signOut: () => void
  /** Present in the demo only: the ready-made people one can enter as. */
  demoUsers: DemoUser[] | null
  /** How the program runs right now: on this computer (local), as the demo, or with Supabase (cloud). */
  mode?: Mode
}

export const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const s = useContext(SessionContext)
  if (!s) throw new Error('No session')
  return s
}
