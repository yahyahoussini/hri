// Buying: deliveries from suppliers and their invoices, what is to pay, the suppliers' accounts,
// the cheques and effets given to them, and the orders sent to them. Each tab lives in src/screens/purchases/.
import { useState } from 'react'
import { Truck } from 'lucide-react'
import { rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { Button, PageHead, Seg, useLoad, useToast } from '../ui/kit'
import { ChequesTab } from './purchases/Cheques'
import { DeliveriesTab } from './purchases/Deliveries'
import { DepositsTab } from './purchases/Deposits'
import { DuesTab } from './purchases/Dues'
import { OrdersTab } from './purchases/Orders'
import { ReceiveForm, takeDraft } from './purchases/Receive'
import { SuppliersTab } from './purchases/Suppliers'
import { HelpButton } from '../ui/Help'
import type { HelpId } from '../lib/help/topics'

type Tab = 'deliveries' | 'orders' | 'dues' | 'suppliers' | 'cheques' | 'deposits'
const TABS: Tab[] = ['deliveries', 'orders', 'dues', 'suppliers', 'cheques', 'deposits']
/** The tab another screen asked for (the dashboard's "À commander" opens the orders); read once. */
export const TAB_KEY = 'hri.buy.tab'
const takeTab = (): Tab => {
  try {
    const v = sessionStorage.getItem(TAB_KEY)
    if (v !== null) sessionStorage.removeItem(TAB_KEY)
    return TABS.includes(v as Tab) ? (v as Tab) : 'deliveries'
  } catch { return 'deliveries' }
}
/** The help video of each tab (ui/Help.tsx). */
const HELP_OF: Record<Tab, HelpId> = { deliveries: 'purchases', orders: 'purchases.orders', dues: 'purchases', suppliers: 'purchases.suppliers', cheques: 'purchases.cheques', deposits: 'purchases.deposits' }

export default function Purchases() {
  const { t } = useI18n()
  const s = useSession()
  const toast = useToast()
  const [tab, setTab] = useState<Tab>(takeTab)
  const [version, setVersion] = useState(0)
  // A delivery left half-entered to create an unknown product comes back open.
  const [draft, setDraft] = useState(takeDraft)
  const [receive, setReceive] = useState(() => draft !== null)
  const suppliers = useLoad(() => rpc('list_suppliers', { p_org: s.org, p_include_inactive: true }), [s.org, version])
  const changed = () => setVersion((v) => v + 1)
  const close = () => { setReceive(false); setDraft(null) }
  const sups: any[] = suppliers.data ?? []
  return (
    <div>
      <PageHead kicker={t('purchases.kicker')} title={t('nav.purchases')} sub={t('purchases.sub')} help={<HelpButton id={HELP_OF[tab]} />}
        actions={<Button icon={<Truck className="h-4 w-4" />} disabled={!suppliers.data} onClick={() => setReceive(true)}>{t('purchases.receive')}</Button>} />
      <div className="mb-4 max-w-full overflow-x-auto">
        <Seg value={tab} onChange={setTab} options={TABS.map((x) => ({ value: x, label: t(`purchases.tab_${x}`) }))} />
      </div>
      {tab === 'deliveries' && <DeliveriesTab suppliers={sups} version={version} onReceive={() => setReceive(true)} onChanged={changed} />}
      {tab === 'orders' && <OrdersTab suppliers={sups} version={version} onChanged={changed} />}
      {tab === 'dues' && <DuesTab version={version} onChanged={changed} />}
      {tab === 'suppliers' && <SuppliersTab version={version} onChanged={changed} />}
      {tab === 'cheques' && <ChequesTab version={version} onChanged={changed} />}
      {tab === 'deposits' && <DepositsTab version={version} onChanged={changed} />}
      {receive && suppliers.data && (
        <ReceiveForm suppliers={sups} draft={draft} onClose={close}
          onDone={() => { close(); toast(t('purchases.received')); changed() }} />
      )}
    </div>
  )
}
