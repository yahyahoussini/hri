// Production driver: the same API functions, served by Supabase.
// It is switched on by setting VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { HriError, type Driver } from './api'

export interface Cloud extends Driver {
  kind: 'cloud'
  client: SupabaseClient
}

export function cloudDriver(url: string, anonKey: string): Cloud {
  const client = createClient(url, anonKey)
  return {
    kind: 'cloud',
    client,
    async rpc(fn, args = {}) {
      const { data, error } = await client.rpc(fn, args)
      if (error) {
        const m = /^hri:([a-z_]+)$/.exec(error.message ?? '')
        if (m) {
          let detail: any = {}
          try { detail = JSON.parse(error.details ?? '{}') } catch { /* keep {} */ }
          throw new HriError(m[1], detail)
        }
        throw new Error(error.message)
      }
      return data
    },
  }
}
