// The window that comes up when a ticket did not come out of the printer (switched off, unplugged,
// out of paper, held by another program). The sale is saved already: this only deals with the paper.
// "Réessayer" sends the same ticket again; "Imprimer avec Windows" prints it through the print window.
// One copy of it is shown even when several screens mount it.
import { useEffect, useState } from 'react'
import { Monitor, RotateCw } from 'lucide-react'
import { useI18n } from '../i18n'
import { Button, Modal, Note, useToast } from '../../ui/kit'
import { reportTrouble, useTrouble } from './live'
import { DeviceError } from './transport'
import { printRowsWithWindow } from './windowPrint'

let holder: number | null = null
let ids = 0

export function PrintTroubleDialog() {
  const { t } = useI18n()
  const toast = useToast()
  const trouble = useTrouble()
  const [mine] = useState(() => ++ids)
  const [owner, setOwner] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (holder === null) holder = mine
    setOwner(holder === mine)
    return () => { if (holder === mine) holder = null }
  }, [mine])
  if (!trouble || !owner) return null
  const close = () => reportTrouble(null)
  const retry = async () => {
    setBusy(true)
    try { await trouble.retry(); toast(t('devx.trouble_printed')) } catch { /* the dialog shows the new fault */ } finally { setBusy(false) }
  }
  const windows = () => {
    try { printRowsWithWindow(trouble.rows, trouble.paper, trouble.dir); close() } catch (e) { toast(t(`device.err.${e instanceof DeviceError ? e.fault : 'failed'}`), 'bad') }
  }
  return (
    <>
      <Modal title={t('devx.trouble_title')} onClose={close}
        footer={<div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" icon={<Monitor className="h-4 w-4" />} onClick={windows}>{t('devx.trouble_windows')}</Button>
          <Button icon={<RotateCw className="h-4 w-4" />} busy={busy} autoFocus onClick={retry}>{t('devx.trouble_retry')}</Button>
        </div>}>
        <div className="space-y-3">
          <p className="text-[15px] font-bold text-ink">{t(`device.err.${trouble.fault}`)}</p>
          <Note tone="ok">{t('devx.trouble_saved')}</Note>
        </div>
      </Modal>
    </>
  )
}
