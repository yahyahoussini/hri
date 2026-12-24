// The small piece in the till's header that says where the receipt printer stands: ready, not
// connected, or printing through Windows. One tap opens Settings › Devices (for whoever may open the
// settings; a cashier is told to call the manager). It also carries the window that offers to try a
// ticket again when it did not come out, so the till needs this one line to get both.
import { Printer } from 'lucide-react'
import { settingsTab } from '../../screens/Settings'
import { useI18n } from '../i18n'
import { useSession } from '../session'
import { cx, useToast } from '../../ui/kit'
import { usePrinterState } from './live'
import { PrintTroubleDialog } from './trouble'

const DOT = { checking: 'bg-line', ready: 'bg-ok', spool: 'bg-mute', off: 'bg-warn', windows: 'bg-mute' } as const

export function DeviceStatus() {
  const { t } = useI18n()
  const s = useSession()
  const toast = useToast()
  const state = usePrinterState()
  const label = t(`devx.status_${state}`)
  const go = () => {
    if (!s.can('org.manage')) { toast(t('devx.status_no_right'), 'bad'); return }
    settingsTab.next = 'devices'
    s.go('settings')
  }
  return (
    <>
      <button type="button" onClick={go} title={t('devx.status_open')} data-printer-state={state}
        className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[12.5px] font-bold',
          state === 'off' ? 'border-warn/50 text-warn' : 'border-line text-body')}>
        <Printer className="h-3.5 w-3.5" />
        <span className={cx('inline-block h-2 w-2 rounded-full', DOT[state])} />
        {label}
      </button>
      <PrintTroubleDialog />
    </>
  )
}

/**
 * For the program's frame, once: finds the printer again at start without a click (devices the browser
 * already allows) and shows the window for a ticket that did not come out, on every screen (Tickets too).
 */
export function DevicesWatcher() {
  usePrinterState()
  return <PrintTroubleDialog />
}
