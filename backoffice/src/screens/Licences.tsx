// Licence codes: making one from the contract, handing it over, stopping and bringing back,
// and the signed list of stopped licences that goes next to the shop program.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Copy, Download, FileText, KeyRound, Mail, MessageCircle, Printer, Search } from 'lucide-react'
import { HriError } from '../../../src/lib/api'
import { useI18n, type T } from '../../../src/lib/i18n'
import { signStatusList, STATUS_FILE } from '../../../src/lib/licence'
import { translate } from '../../../src/lib/i18n'
import type { Lang } from '../../../src/lib/types'
import { signFor } from '../lib/codes'
import { codeMessage as composeCode } from '../lib/compose'
import { fmtDate } from '../lib/links'
import { useCompose } from '../ui/Messages'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Spinner, useAction, useLoad, useToast } from '../../../src/ui/kit'
import { copyText, download, mailLink, waLink } from '../lib/share'
import { unlockedKey, unlockKey } from '../lib/signing'
import { ConfirmBox, LicenceBadge, PassInput, SectionTitle, STOP_REASONS, Tabs, useBo, type Row } from '../ui/bits'

/** A licence, or the contract it will be made from, in plain words. */
export function licenceWords(t: T, date: (iso: string | null | undefined) => string, l: Row): string {
  const parts = (l.modules as string[]).map((m) => t(`bo.part.${m}`)).join(', ')
  const until = l.kind === 'lifetime' ? t('bo.words.lifetime') : t('bo.words.until', { date: date(l.until ?? l.paid_until) })
  const grace = l.kind === 'lifetime' ? '' : ` ${t('bo.words.grace', { n: l.grace ?? l.grace_days })}`
  const where = l.device ? t('bo.words.device', { code: l.device }) : t('bo.words.any_device')
  return `${t(`bo.kind.${l.kind}`)} · ${until}.${grace} ${t('bo.words.tills', { n: l.tills })} ${t('bo.words.parts', { parts: parts || t('bo.words.till_only') })} ${where}`
}

/** The private key, opened with the signing passphrase when it is not open already. */
export function useSigningKey() {
  const s = useBo()
  const info = useLoad(() => s.api<{ public_key: string; sealed: any; is_demo: boolean }>('bo_key_get'), [])
  const [pass, setPass] = useState('')
  const needPass = !!info.data && !unlockedKey(info.data.public_key)
  const get = async (): Promise<JsonWebKey> => {
    const k = info.data
    if (!k) throw new HriError('bo_no_key')
    return unlockedKey(k.public_key) ?? await unlockKey(k.sealed, pass, k.public_key)
  }
  return { info, needPass, pass, setPass, get }
}

export function KeyPassField({ k }: { k: ReturnType<typeof useSigningKey> }) {
  const { t } = useI18n()
  const n = useBo().me.sign_idle_minutes
  if (k.info.error) return <Refused error={k.info.error} />
  if (!k.info.data) return <Spinner />
  if (k.info.data.is_demo) return <Note tone="warn">{t('bo.frame.demo_key')}</Note>
  if (!k.needPass) return <div className="text-[12.5px] text-mute">{t('bo.sign.open', { n })}</div>
  return (
    <Field label={t('bo.key.sign_pass')} hint={t('bo.sign.hint', { n })}>
      <PassInput name="sign-pass" value={k.pass} onChange={k.setPass} autoFocus />
    </Field>
  )
}

/** Makes a code from the client's contract. */
export function MakeCode({ client, devices, onClose, onMade }: { client: Row; devices: Row[]; onClose: () => void; onMade: (line: Row) => void }) {
  const { t, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const k = useSigningKey()
  // Proposed: the computer of the code in use; for a single till with one known computer, that one.
  const [device, setDevice] = useState<string>(() => {
    const codes = devices.map((d) => d.code as string)
    if (client.licence_device && codes.includes(client.licence_device)) return client.licence_device
    return Number(client.tills) === 1 && codes.length === 1 ? codes[0] : ''
  })
  const sign = () => act.run(async () => {
    const jwk = await k.get()
    onMade(await signFor(s.api, client.id, device || null, jwk))
  })
  return (
    <Modal title={t('bo.code.make_title', { shop: client.shop_name })} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={!k.info.data || (k.needPass && k.pass.length === 0)} icon={<KeyRound className="h-4 w-4" />} onClick={sign}>{t('bo.code.sign')}</Button>
      </>
    }>
      <div className="space-y-3">
        <SectionTitle>{t('bo.code.preview')}</SectionTitle>
        <p className="rounded-btn bg-panel p-3 text-[14px] font-semibold text-ink">{licenceWords(t, date, { ...client, device: device || null, until: client.paid_until, grace: client.grace_days })}</p>
        <Field label={t('bo.code.device')} hint={t('bo.code.device_hint')}>
          <select className="input" value={device} onChange={(e) => setDevice(e.target.value)}>
            <option value="">{t('bo.words.any_device')}</option>
            {devices.map((d) => <option key={d.id} value={d.code}>{d.code}{d.name ? ` · ${d.name}` : ''}</option>)}
          </select>
        </Field>
        <KeyPassField k={k} />
      </div>
    </Modal>
  )
}

/** The words of a licence in the client's own language (for the message that carries it). */
export const termsIn = (l: Row) => (lang: Lang) =>
  licenceWords((k, v) => translate(lang, k, v) ?? k, (iso) => fmtDate(lang, iso), l)

/** A code, ready to hand over: copy, WhatsApp, e-mail, file, printed certificate. */
export function CodeSheet({ licence, client, onClose, onSent }: { licence: Row; client: Row; onClose: () => void; onSent: () => void }) {
  const { t, date } = useI18n()
  const s = useBo()
  const toast = useToast()
  const [printing, setPrinting] = useState(false)
  const words = licenceWords(t, date, licence)
  const ctx = useCompose()
  const text = composeCode(ctx, client, licence, termsIn(licence), licence.reason === 'renew').text
  const sent = async (how: string) => {
    try { await s.api('bo_licence_sent', { p_id: licence.id, p_how: how }); onSent() } catch { /* the code was handed over all the same */ }
  }
  const phone = client.whatsapp ?? client.phone
  const print = () => {
    setPrinting(true)
    setTimeout(() => {
      try { if (!/jsdom/i.test(navigator.userAgent)) window.print() } catch { /* no printer */ }
      void sent('print')
      setTimeout(() => setPrinting(false), 500)
    }, 50)
  }
  return (
    <>
      <Modal wide title={t('bo.code.ready', { id: licence.id })} sub={client.shop_name} onClose={onClose}>
        <div className="space-y-3">
          {licence.demo_key && <Note tone="warn">{t('bo.code.demo_signed')}</Note>}
          <p className="text-[14px] font-semibold text-ink">{words}</p>
          <textarea readOnly dir="ltr" aria-label={t('bo.code.code')} className="input h-28 font-mono text-[12px]" value={licence.code} onFocus={(e) => e.currentTarget.select()} />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={<Copy className="h-4 w-4" />} onClick={async () => {
              if (await copyText(licence.code)) toast(t('bo.code.copied')); else toast(t('bo.code.copy_failed'), 'bad')
              void sent('copy')
            }}>{t('bo.code.copy')}</Button>
            {phone && (
              <a className="inline-flex items-center gap-2 rounded-btn bg-ok px-4 py-2.5 text-[14px] font-bold text-white" href={waLink(phone, text)} target="_blank" rel="noopener noreferrer" onClick={() => void sent('whatsapp')}>
                <MessageCircle className="h-4 w-4" />{t('bo.code.whatsapp')}
              </a>
            )}
            <a className="inline-flex items-center gap-2 rounded-btn border border-line bg-white px-4 py-2.5 text-[14px] font-bold text-ink" href={mailLink(client.email, t('bo.code.mail_subject', { id: licence.id }), text)} onClick={() => void sent('email')}>
              <Mail className="h-4 w-4" />{t('bo.code.email')}
            </a>
            <Button variant="secondary" icon={<FileText className="h-4 w-4" />} onClick={() => { download(`hri-licence-${licence.id}.txt`, text); void sent('file') }}>{t('bo.code.file')}</Button>
            <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={print}>{t('bo.code.print')}</Button>
          </div>
          {!phone && <div className="text-[12.5px] text-mute">{t('bo.code.no_phone')}</div>}
          <Note tone="brand">{t('bo.code.how_to_enter')}</Note>
        </div>
      </Modal>
      {printing && createPortal(
        <div className="print-sheet hidden p-10 text-ink print:block">
          <div className="mb-6 flex items-baseline justify-between border-b-2 border-ink pb-3">
            <div className="text-[28px] font-extrabold">HRI</div>
            <div className="text-[14px]">{t('bo.cert.title')}</div>
          </div>
          <table className="mb-6 w-full text-[14px]">
            <tbody>
              <tr><td className="py-1 pe-4 text-body">{t('bo.cert.shop')}</td><td className="font-bold">{client.shop_name}</td></tr>
              <tr><td className="py-1 pe-4 text-body">{t('bo.cert.owner')}</td><td>{client.owner_name ?? '—'}</td></tr>
              <tr><td className="py-1 pe-4 text-body">{t('bo.cert.city')}</td><td>{client.city ?? '—'}</td></tr>
              <tr><td className="py-1 pe-4 text-body">{t('bo.cert.number')}</td><td className="font-bold">{licence.id}</td></tr>
              <tr><td className="py-1 pe-4 text-body">{t('bo.cert.issued')}</td><td>{date(licence.issued)}</td></tr>
              <tr><td className="py-1 pe-4 align-top text-body">{t('bo.cert.terms')}</td><td>{words}</td></tr>
            </tbody>
          </table>
          <div className="mb-2 text-[13px] font-bold">{t('bo.cert.code')}</div>
          <div dir="ltr" className="break-all rounded-btn border border-ink p-3 font-mono text-[11px]">{licence.code}</div>
          <p className="mt-4 text-[13px]">{t('bo.code.how_to_enter')}</p>
          <div className="mt-10 border-t border-line pt-3 text-[12.5px] text-body">
            {[s.me.seller.name, s.me.seller.phone, s.me.seller.email].filter(Boolean).join(' · ')}
          </div>
        </div>, document.body)}
    </>
  )
}

/** Signs the list of stopped licences and hands it over as hri-licences.txt. */
export function PublishList({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const k = useSigningKey()
  const go = () => act.run(async () => {
    const jwk = await k.get()
    const d = await s.api<Row>('bo_status_list_draft')
    const body = await signStatusList(d.list, jwk)
    await s.api('bo_status_list_save', { p_list: d.list, p_body: body })
    download(STATUS_FILE, body)
    onDone()
  }, t('bo.stoplist.published'))
  return (
    <Modal title={t('bo.stoplist.publish')} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={!k.info.data || (k.needPass && k.pass.length === 0)} icon={<Download className="h-4 w-4" />} onClick={go}>{t('bo.stoplist.sign_download')}</Button>
      </>
    }>
      <div className="space-y-3">
        <p className="text-[14px] text-body">{t('bo.stoplist.explain')}</p>
        <KeyPassField k={k} />
      </div>
    </Modal>
  )
}

const STATUS_TABS = ['all', 'live', 'replaced', 'over', 'stopped'] as const

export function Licences() {
  const { t, date } = useI18n()
  const s = useBo()
  const [status, setStatus] = useState<(typeof STATUS_TABS)[number]>('all')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<Row | null>(null)
  const [stopping, setStopping] = useState<Row | null>(null)
  const [publish, setPublish] = useState(false)
  const [shown, setShown] = useState(100)
  const list = useLoad(() => s.api<Row>('bo_licences', { p_filter: { q, status: status === 'all' ? '' : status } }), [q, status])
  const lists = useLoad(() => (s.can('stoplist') ? s.api<Row>('bo_status_lists') : Promise.resolve(null)), [list.data])
  const d = list.data
  const last = lists.data?.lists?.[0]
  const reload = () => list.reload()

  return (
    <div>
      <PageHead kicker={t('bo.nav.licences')} title={t('bo.licences.title')} sub={t('bo.licences.sub')} />
      {!s.can('licences.sign') && <div className="mb-4"><Note tone="brand">{t('bo.code.owner_only')}</Note></div>}
      {s.can('stoplist') && lists.data && (
        <Card className="mb-4 p-4">
          <SectionTitle right={lists.data.dirty ? <Badge tone="warn">{t('bo.stoplist.dirty')}</Badge> : <Badge tone="ok">{t('bo.stoplist.clean')}</Badge>}>{t('bo.stoplist.title')}</SectionTitle>
          <p className="text-[13.5px] text-body">{t('bo.stoplist.status', { n: lists.data.stopped.length, serial: lists.data.serial })}</p>
          <Note tone="brand">{t('bo.stoplist.upload', { file: STATUS_FILE })}</Note>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => setPublish(true)} icon={<KeyRound className="h-4 w-4" />}>{t('bo.stoplist.publish')}</Button>
            {last && <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={() => download(STATUS_FILE, last.body)}>{t('bo.stoplist.again', { serial: last.serial })}</Button>}
          </div>
        </Card>
      )}
      <Tabs value={status} onChange={setStatus} options={STATUS_TABS.map((x) => ({ value: x, label: x === 'all' ? t('bo.common.all') : t(`bo.lic.status_${x}`) }))} />
      <div className="relative mb-3 max-w-md">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
        <input className="input ps-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('bo.licences.search')} aria-label={t('bo.licences.search')} />
      </div>
      {list.error ? <Refused error={list.error} /> : !d ? <Spinner /> : d.licences.length === 0 ? (
        <Card><Empty icon={<KeyRound className="h-6 w-6" />} title={t('bo.licences.empty')} sub={t('bo.licences.empty_sub')} /></Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13.5px]">
            <thead>
              <tr className="border-b border-line text-[11.5px] uppercase tracking-wider text-mute">
                <th className="px-4 py-2.5 text-start font-bold">{t('bo.licences.col_id')}</th>
                <th className="px-2 py-2.5 text-start font-bold">{t('bo.clients.col_shop')}</th>
                <th className="px-2 py-2.5 text-start font-bold">{t('bo.clients.col_contract')}</th>
                <th className="px-2 py-2.5 text-start font-bold">{t('bo.licences.col_sent')}</th>
                <th className="px-2 py-2.5 text-start font-bold">{t('bo.clients.col_state')}</th>
                <th className="px-4 py-2.5 text-end font-bold" />
              </tr>
            </thead>
            <tbody>
              {d.licences.slice(0, shown).map((l: Row) => (
                <tr key={l.id} className="border-b border-line last:border-b-0">
                  <td className="px-4 py-2.5 font-bold text-ink">
                    <button type="button" className="hover:text-brand" onClick={() => setOpen(l)}>{l.id}</button>
                    <div className="text-[12px] font-normal text-mute">{t(`bo.reason.${l.reason}`)} · {date(l.made_at)}</div>
                  </td>
                  <td className="px-2 py-2.5"><button type="button" className="font-semibold text-ink hover:text-brand" onClick={() => s.go('client', l.client_id)}>{l.shop_name}</button></td>
                  <td className="px-2 py-2.5 text-body">{t(`bo.kind.${l.kind}`)}{l.until ? ` · ${t('bo.common.until', { date: date(l.until) })}` : ''}</td>
                  <td className="px-2 py-2.5 text-body">{l.sent_at ? `${t(`bo.sent.${l.sent_how}`)} · ${date(l.sent_at)}` : <Badge tone="warn">{t('bo.licences.not_sent')}</Badge>}</td>
                  <td className="px-2 py-2.5"><LicenceBadge status={l.status} />{l.stopped_reason && <div className="text-[12px] text-mute">{t(`bo.stop.${l.stopped_reason}`)}</div>}</td>
                  <td className="px-4 py-2.5 text-end">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="soft" onClick={() => setOpen(l)}>{t('bo.licences.show')}</Button>
                      {s.can('stoplist') && (l.stopped_at
                        ? <Button size="sm" variant="secondary" onClick={() => setStopping(l)}>{t('bo.licences.resume')}</Button>
                        : <Button size="sm" variant="ghost" onClick={() => setStopping(l)}>{t('bo.licences.stop')}</Button>)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.licences.length > shown && (
            <button type="button" className="w-full border-t border-line py-2.5 text-[13px] font-bold text-brand" onClick={() => setShown(shown + 400)}>
              {t('bo.today.more', { n: d.licences.length - shown })}
            </button>
          )}
        </Card>
      )}
      {open && <CodeSheet licence={open} client={{ shop_name: open.shop_name, whatsapp: open.whatsapp, email: open.email, city: open.city, lang: open.lang }} onClose={() => setOpen(null)} onSent={reload} />}
      {stopping && <StopBox licence={stopping} onClose={() => setStopping(null)} onDone={reload} />}
      {publish && <PublishList onClose={() => setPublish(false)} onDone={() => { setPublish(false); reload() }} />}
    </div>
  )
}

/** Stops a licence (with a reason) or brings it back. */
export function StopBox({ licence, onClose, onDone }: { licence: Row; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const [reason, setReason] = useState<string>('unpaid')
  if (licence.stopped_at) {
    return <ConfirmBox title={t('bo.licences.resume_title', { id: licence.id })} text={t('bo.licences.resume_text')} okLabel={t('bo.licences.resume')}
      onClose={onClose} onOk={async () => { await s.api('bo_licence_resume', { p_id: licence.id }); onDone() }} />
  }
  return (
    <ConfirmBox danger title={t('bo.licences.stop_title', { id: licence.id })} okLabel={t('bo.licences.stop')} onClose={onClose}
      onOk={async () => { await s.api('bo_licence_stop', { p_id: licence.id, p_reason: reason }); onDone() }}
      text={<div className="space-y-3">
        <p>{t('bo.licences.stop_text')}</p>
        <Field label={t('bo.common.reason')}>
          <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
            {STOP_REASONS.map((r) => <option key={r} value={r}>{t(`bo.stop.${r}`)}</option>)}
          </select>
        </Field>
      </div>} />
  )
}
