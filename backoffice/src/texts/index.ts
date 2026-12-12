// The back office's own dictionary, added to the shop program's at start-up.
// Keys built at run time (t(`bo.state.${x}`)) take their codes from the lists in FAMILIES.
import { addTexts } from '../../../src/lib/i18n'
import type { Row } from '../../../src/lib/dict/base'
import { CORE, ERRORS } from './core'
import { CLIENTS } from './clients'
import { MORE } from './more'
import { AUTO } from './auto'
import { SERVER } from './server'
import { TEMPLATE_IDS, TEMPLATES } from '../lib/links'

export const TEXTS: Record<string, Row> = { ...CORE, ...ERRORS, ...CLIENTS, ...MORE, ...AUTO, ...SERVER }
addTexts(TEXTS)

const actions = [
  'account.first', 'account.signed_in', 'account.locked', 'account.added', 'account.changed', 'account.passphrase_reset', 'account.passphrase_changed', 'account.unlocked',
  'client.added', 'client.changed', 'client.lost', 'client.back', 'client.removed', 'contract.set', 'contract.changed', 'charge.added', 'charge.cancelled',
  'payment.recorded', 'payment.voided', 'renewal.made', 'licence.made', 'licence.sent', 'licence.stopped', 'licence.resumed',
  'device.added', 'device.changed', 'device.removed', 'consent.recorded', 'consent.withdrawn',
  'backup.received', 'backup.shop_linked', 'backup.handed_back', 'backup.opened', 'backup.removed',
  'key.made', 'key.replaced', 'key.resealed', 'settings.changed', 'export.made', 'stoplist.published', 'demo.loaded', 'demo.removed',
  'offer.saved', 'offer.removed', 'settings.messages', 'message.sent', 'activation.asked',
  'link.made', 'link.asked', 'link.approved', 'link.refused', 'link.revoked', 'shop.options', 'pay.asked', 'pay.received', 'pay.refused', 'pay.cancelled', 'pay.card_forgotten', 'report.sent_again',
]

/** Prefix → the codes that can follow it on screen. */
export const FAMILIES: Record<string, string[]> = {
  'bo.act.': actions,
  'bo.family.': ['account', 'client', 'contract', 'charge', 'payment', 'renewal', 'licence', 'device', 'consent', 'backup', 'key', 'settings', 'export', 'stoplist', 'demo', 'offer', 'message', 'activation', 'link', 'shop', 'pay', 'report'],
  'bo.state.': ['trial', 'trial_ended', 'active', 'grace', 'ended', 'stopped', 'lost'],
  'bo.kind.': ['trial', 'monthly', 'yearly', 'lifetime'],
  'bo.part.': ['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup'],
  'bo.role.': ['owner', 'sales', 'support'],
  'bo.role_desc.': ['owner', 'sales', 'support'],
  'bo.nav.': ['today', 'watch', 'clients', 'licences', 'money', 'backups', 'analytics', 'access', 'journal', 'safety', 'setup'],
  'bo.first.step_': ['account', 'key', 'config'],
  'bo.todo.': ['collect', 'call', 'renew', 'convert', 'make_code', 'send_code', 'ask_backup'],
  'bo.client.': ['shop_name', 'owner_name', 'phone', 'whatsapp', 'email', 'city', 'address', 'ice'],
  'bo.contract.price_': ['monthly', 'yearly', 'lifetime'],
  'bo.charge.': ['first', 'period', 'lifetime', 'extra'],
  'bo.method.': ['cash', 'transfer', 'cheque', 'card', 'other'],
  'bo.lic.status_': ['live', 'replaced', 'over', 'stopped'],
  'bo.licstat.': ['none', 'outdated', 'unsent', 'ok', 'stopped'],
  'bo.reason.': ['new', 'renew', 'change', 'move'],
  'bo.sent.': ['whatsapp', 'email', 'file', 'print', 'copy', 'hand', 'server'],
  'bo.stop.': ['unpaid', 'moved', 'mistake', 'ended', 'other'],
  'bo.settings.': ['seller_name', 'seller_phone', 'seller_whatsapp', 'seller_email', 'trial_days', 'auto_lock_minutes', 'keep_backups'],
  'bo.lang.': ['fr', 'ar', 'en'],
  'bo.new.step_': ['who', 'what', 'devices'],
  'bo.new.link_': ['usb', 'serial', 'browser'],
  'bo.new.': ['drawer', 'scanner', 'card'],
  'bo.setup.': ['biz_name', 'biz_ice', 'biz_address', 'biz_phone', 'sign_idle_minutes', 'due_days', 'trial_warn_days', 'backup_days'],
  'bo.tpl.': TEMPLATE_IDS,
  'bo.tpl_subject.': TEMPLATE_IDS,
  'bo.tplname.': TEMPLATE_IDS,
  'bo.blank.': [...new Set(Object.values(TEMPLATES).flat())],
  'bo.due.k.': ['renew_paid', 'to_make', 'unsent', 'late', 'ending', 'grace', 'trial', 'backup'],
  'bo.due.d.': ['ending', 'grace', 'trial'],
  'bo.watch.rep_': ['day', 'week', 'month', 'year'],
  'bo.watch.req_': ['new_device', 'again'],
  'bo.watch.pay_st_': ['open', 'paid', 'cancelled', 'expired', 'failed'],
  'bo.watch.pay_by_': ['shop', 'seller', 'auto'],
  'bo.watch.opt_': ['watch', 'watch_hint', 'report_mail', 'report_mail_hint', 'report_whatsapp', 'report_whatsapp_hint', 'pay_online', 'pay_online_hint', 'auto_pay', 'auto_pay_hint'],
  'bo.watch.wa_from_': ['seller', 'shop', 'file'],
}
