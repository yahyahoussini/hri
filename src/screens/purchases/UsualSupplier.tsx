// The product form's "Fournisseur habituel": the supplier a product is usually ordered from, and the supplier's own
// reference for it. Shown to the owner and the gérant (they set it); saved after the product, through
// set_product_supplier. Achats › Commandes lists a product under this supplier, else under the one it was last
// bought from.
import { useState, type ReactNode } from 'react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Field, useLoad } from '../../ui/kit'

export interface UsualSupplier {
  /** The field, or null when the reader may not set it. */
  node: ReactNode
  /** Saves the choice for the product just saved, when it changed. */
  save: (productId: string) => Promise<void>
  /** Empties the field for the next product (chain entry). */
  reset: () => void
}

export function useUsualSupplier(productId: string | undefined): UsualSupplier {
  const { t } = useI18n()
  const s = useSession()
  const shown = s.has('purchases') && (s.m.role === 'owner' || s.m.role === 'gerant') && s.can('catalog.manage') && s.can('purchases.manage')
  const suppliers = useLoad(() => (shown ? rpc('list_suppliers', { p_org: s.org }) : Promise.resolve([])), [s.org, shown])
  const now = useLoad(() => (shown && productId ? rpc('product_supplier', { p_org: s.org, p_product: productId }) : Promise.resolve(null)), [s.org, shown, productId])
  const [typed, setTyped] = useState<{ supplier: string; ref: string } | null>(null)
  const supplier = typed?.supplier ?? now.data?.supplier_id ?? ''
  const ref = typed?.ref ?? now.data?.supplier_ref ?? ''
  const set = (patch: Partial<{ supplier: string; ref: string }>) => setTyped({ supplier, ref, ...patch })
  const last = now.data?.last
  const node = shown ? (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="usual-supplier">
      <Field label={t('reorder.usual_supplier')} hint={!supplier && last ? t('reorder.usual_last', { name: last.name }) : t('reorder.usual_hint')}>
        <select className="input" value={supplier} aria-label={t('reorder.usual_supplier')} onChange={(e) => set({ supplier: e.target.value })}>
          <option value="">{t('reorder.usual_none')}</option>
          {((suppliers.data ?? []) as any[]).filter((x) => x.is_active || x.id === supplier).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </Field>
      <Field label={t('reorder.supplier_ref')} hint={t('reorder.supplier_ref_hint')}>
        <input className="input" dir="ltr" value={ref} aria-label={t('reorder.supplier_ref')} onChange={(e) => set({ ref: e.target.value })} />
      </Field>
    </div>
  ) : null
  return {
    node,
    save: async (pid) => {
      if (!shown || typed === null) return
      await rpc('set_product_supplier', { p_org: s.org, p_product: pid, p_supplier: typed.supplier || null, p_ref: typed.ref.trim() || null })
    },
    // The next product of a shelf usually comes from the same supplier: the choice stays, the reference goes.
    reset: () => setTyped((x) => (x ? { supplier: x.supplier, ref: '' } : null)),
  }
}
