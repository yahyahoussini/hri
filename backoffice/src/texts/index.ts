// The back office's own dictionary, added to the shop program's at start-up.
// Keys built at run time (t(`bo.state.${x}`)) take their codes from the lists in FAMILIES.
import { addTexts } from '../../../src/lib/i18n'
import type { Row } from '../../../src/lib/dict/base'
import { CORE, ERRORS } from './core'
import { CLIENTS } from './clients'
import { MORE } from './more'

export const TEXTS: Record<string, Row> = { ...CORE, ...ERRORS, ...CLIENTS, ...MORE }
addTexts(TEXTS)

const actions = [
  'account.first', 'account.signed_in', 'account.locked', 'account.added', 'account.changed', 'account.passphrase_reset', 'account.passphrase_changed', 'account.unlocked',
  'client.added', 'client.changed', 'client.lost', 'client.back', 'client.removed', 'contract.set', 'contract.changed', 'charge.added', 'charge.cancelled',
  'payment.recorded', 'payment.voided', 'renewal.made', 'licence.made', 'licence.sent', 'licence.stopped', 'licence.resumed',
  'device.added', 'device.changed', 'device.removed', 'consent.recorded', 'consent.withdrawn',
  'backup.received', 'backup.shop_linked', 'backup.handed_back', 'backup.opened', 'backup.removed',
  'key.made', 'key.replaced', 'key.resealed', 'settings.changed', 'export.made', 'stoplist.published', 'demo.loaded', 'demo.removed',
]

/** Prefix → the codes that can follow it on screen. */
export const FAMILIES: Record<string, string[]> = {
  'bo.act.': actions,
  'bo.family.': ['account', 'client', 'contract', 'charge', 'payment', 'renewal', 'licence', 'device', 'consent', 'backup', 'key', 'settings', 'export', 'stoplist', 'demo'],
  'bo.state.': ['trial', 'trial_ended', 'active', 'grace', 'ended', 'stopped', 'lost'],
  'bo.kind.': ['trial', 'monthly', 'yearly', 'lifetime'],
  'bo.part.': ['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup'],
  'bo.role.': ['owner', 'sales', 'support'],
  'bo.role_desc.': ['owner', 'sales', 'support'],
  'bo.nav.': ['today', 'clients', 'licences', 'money', 'backups', 'analytics', 'access', 'journal', 'safety'],
  'bo.first.step_': ['account', 'key', 'config'],
  'bo.todo.': ['collect', 'call', 'renew', 'convert', 'make_code', 'send_code', 'ask_backup'],
  'bo.client.': ['shop_name', 'owner_name', 'phone', 'whatsapp', 'email', 'city', 'address', 'ice'],
  'bo.contract.price_': ['monthly', 'yearly', 'lifetime'],
  'bo.charge.': ['first', 'period', 'lifetime', 'extra'],
  'bo.method.': ['cash', 'transfer', 'cheque', 'card', 'other'],
  'bo.lic.status_': ['live', 'replaced', 'over', 'stopped'],
  'bo.licstat.': ['none', 'outdated', 'unsent', 'ok', 'stopped'],
  'bo.reason.': ['new', 'renew', 'change', 'move'],
  'bo.sent.': ['whatsapp', 'email', 'file', 'print', 'copy', 'hand'],
  'bo.stop.': ['unpaid', 'moved', 'mistake', 'ended', 'other'],
  'bo.settings.': ['seller_name', 'seller_phone', 'seller_whatsapp', 'seller_email', 'trial_days', 'auto_lock_minutes', 'keep_backups'],
}
