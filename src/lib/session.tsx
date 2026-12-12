// Who is signed in, in which shop, with which role, and what that role may do.
// The screens only use this to decide what to SHOW; the database decides what is ALLOWED.
import { createContext, useContext } from 'react'
import type { Ctx, Membership, Register } from './types'
import type { DemoUser } from './demoSeed'

export interface Session {
  ctx: Ctx
  m: Membership
  org: string
  name: string
  can: (permission: string) => boolean
  /** The till this device works on. */
  register: Register | null
  reload: () => Promise<void>
  signOut: () => void
  /** Present in the demo only: the ready-made people one can enter as. */
  demoUsers: DemoUser[] | null
}

export const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const s = useContext(SessionContext)
  if (!s) throw new Error('No session')
  return s
}
