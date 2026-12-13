// The shop's own settings, for the owner: who the shop is (as printed on tickets),
// its devices, where its reports go (and its closing time), its licence and its backups.
// The shop's details live here only (one "Magasin" tab).
import { useState } from 'react'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { PageHead, Seg } from '../ui/kit'
import ShopSettings from './settings/Shop'
import DevicesSettings from './settings/Devices'
import ReportsSettings from './settings/Reports'
import BackupSettings from './settings/Backup'
import LicenceSettings from './settings/Licence'
import TillsSettings from './Tills'
import LoyaltySettings from './settings/Loyalty'
import { HelpButton } from '../ui/Help'
import type { HelpId } from '../lib/help/topics'

type Tab = 'shop' | 'devices' | 'reports' | 'backup' | 'licence' | 'tills' | 'loyalty'
/** The help video of each tab (ui/Help.tsx). */
const HELP_OF: Record<Tab, HelpId> = {
  shop: 'settings', devices: 'settings.devices', reports: 'settings.reports', backup: 'settings.backup', licence: 'settings.licence', tills: 'settings.tills',
  loyalty: 'settings.loyalty',
}

/** Other screens can send the owner straight to a tab: location.hash = 'settings' after settingsTab.next = 'licence'. */
export const settingsTab: { next: Tab | null } = { next: null }

export default function Settings() {
  const { t } = useI18n()
  const s = useSession()
  // A gérant comes here for the shop's other tills and phones only (Réglages › Caisses et téléphones).
  const owner = s.can('org.manage')
  const [tab, setTab] = useState<Tab>(() => { const first = owner ? settingsTab.next ?? 'shop' : 'tills'; settingsTab.next = null; return first })
  const tabs: Array<{ value: Tab; label: string }> = owner ? [
    { value: 'shop', label: t('settings.tab_shop') },
    { value: 'devices', label: t('settings.tab_devices') },
    ...(s.has('reports') ? [{ value: 'reports' as Tab, label: t('settings.tab_reports') }] : []),
    { value: 'tills', label: t('settings.tab_tills') },
    ...(s.m.role === 'owner' ? [{ value: 'loyalty' as Tab, label: t('promo.loyalty_tab') }] : []),
    { value: 'licence', label: t('settings.tab_licence') },
    { value: 'backup', label: t('settings.tab_backup') },
  ] : [{ value: 'tills', label: t('settings.tab_tills') }]
  return (
    <div>
      <PageHead kicker={t('settings.kicker')} title={t('nav.settings')} sub={t('settings.sub')} help={<HelpButton id={HELP_OF[tab]} />} />
      {/* The tabs sit on their own row, from the start edge like every tab's content (some tabs are narrower than
          the page), and scroll inside themselves when the window is too narrow for all of them. */}
      <div className="-mt-2 mb-4 max-w-full" data-settings-tabs="">
        <Seg value={tab} onChange={setTab} options={tabs} />
      </div>
      {tab === 'shop' && <ShopSettings />}
      {tab === 'devices' && <DevicesSettings />}
      {tab === 'reports' && <ReportsSettings />}
      {tab === 'backup' && <BackupSettings />}
      {tab === 'licence' && <LicenceSettings />}
      {tab === 'tills' && <TillsSettings />}
      {tab === 'loyalty' && <LoyaltySettings />}
    </div>
  )
}
