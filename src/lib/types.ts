export type Role = 'owner' | 'gerant' | 'caissier'
export type Level = 'detail' | 'demi_gros' | 'gros'
export type Lang = 'fr' | 'ar' | 'en'

export interface Register {
  id: string
  name: string
  code: string
  store_id: string
  warehouse_id: string
  open_session: null | { id: string; opened_by: string; opened_at: string; opened_by_name: string | null }
}

/** Where the shop's licence stands (see hri.licence_state). */
export type LicenceState = 'trial' | 'trial_ended' | 'ok' | 'grace' | 'ended' | 'suspended'

export interface LicenceInfo {
  state: LicenceState
  kind: 'trial' | 'lifetime' | 'monthly' | 'yearly'
  until: string | null
  grace_days: number
  id: string | null
  client: string | null
  max_registers: number
  service_until: string | null
}

export interface Membership {
  org_id: string
  org_name: string
  org_status: 'trial' | 'active' | 'suspended'
  trial_ends_at: string | null
  licence: LicenceInfo
  /** The parts of the program that are on for this shop: till, credit, stock, purchases, charges, staff, reports, backup. */
  modules: string[]
  city: string | null
  role: Role
  store_id: string | null
  has_pin: boolean
  permissions: string[]
  settings: {
    allow_negative_stock: boolean; cashier_max_discount_pct: number; default_vat_rate: number; currency: string; default_lang: Lang
    /** False for a shop outside VAT: nothing is sold with VAT and no paper shows any. */
    vat_subject?: boolean; vat_mention?: string | null
    phone: string | null; ice: string | null; address: string | null; ticket_footer: string | null
    /** HH:MM on the shop's clock: the day's report is due after this hour. */
    closing_time: string
    report_email: string | null; report_whatsapp: string | null
  }
  stores: Array<{ id: string; name: string; city: string | null }>
  warehouses: Array<{ id: string; name: string; kind: 'shop' | 'depot'; store_id: string | null }>
  registers: Register[]
}

export interface Ctx {
  user_id: string
  email: string | null
  profile: { full_name: string; phone: string | null; lang: Lang } | null
  is_platform_admin: boolean
  memberships: Membership[]
  invitations: Array<{ token: string; org_name: string; role: Role; expires_at: string }>
}

export interface CatalogProduct {
  id: string
  name: string
  name_ar: string | null
  family_id: string | null
  sku: string | null
  unit: string
  sold_by_weight: boolean
  vat_rate: number
  track_stock: boolean
  min_stock: number
  stock: number | null
  prices: Record<Level, number>
  /** From how many units the demi-gros and the gros price apply by themselves (null: no such step). */
  steps?: { demi_gros: number | null; gros: number | null }
  barcodes: string[]
  packagings: Array<{ id: string; label: string; label_ar: string | null; units: number; prices: Record<Level, number>; barcodes: string[] }>
}
