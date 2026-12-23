// Réglages › Licence. Where the shop's licence stands, what it includes, this computer's code
// (which the seller needs to make a code for it), how to reach the seller, and the box where a
// code from the seller is typed, pasted or loaded. A code is checked here, against the seller's
// public keys, with no internet; a good one is applied at once and the screens follow.
import { useEffect, useState } from 'react'
import { BadgeCheck, Copy, FileUp, KeyRound, Mail, MessageCircle, Phone, Send } from 'lucide-react'
import { useI18n } from '../../lib/i18n'
import { daysLeft, lastDay, PARTS, type Licence } from '../../lib/licence'
import { DEMO_PUBLIC_KEY } from '../../lib/licenceDemoKey'
import { readFileText } from '../../lib/local/files'
import { checkCode, type CodeProblem, type CodeResult } from '../../lib/local/licenceCode'
import { useRuntime } from '../../lib/local/runtime'
import { requestLine, sendToSeller, sendWay } from '../../lib/local/setup'
import type { LocalShop } from '../../lib/local/shop'
import { useSession } from '../../lib/session'
import type { LicenceState } from '../../lib/types'
import { Badge, Button, Card, Modal, Note, cx, useAction, useToast } from '../../ui/kit'
import { SellerLink } from './SellerLink'

const STATE_TONE: Record<LicenceState, 'ok' | 'warn' | 'bad' | 'brand'> = {
  trial: 'brand', trial_ended: 'bad', ok: 'ok', grace: 'warn', ended: 'bad', suspended: 'bad',
}

export default function LicenceSettings() {
  const { t, date } = useI18n()
  const s = useSession()
  const rt = useRuntime()
  const toast = useToast()
  const { busy, run } = useAction()
  const L = s.m.licence
  const shop = s.mode === 'local' ? rt.shop : null
  const demo = s.mode === 'demo' ? rt.demo : null
  const config = rt.config
  const device = shop?.device ?? demo?.device ?? null
  const inUse: Licence | null = shop ? shop.licenceInUse : demo?.licence?.licence ?? null
  const [code, setCode] = useState('')
  const [problem, setProblem] = useState<CodeProblem | null>(null)
  const now = new Date()

  const left = L.state === 'trial' || L.state === 'trial_ended' ? daysLeft(s.m.trial_ends_at, now) : daysLeft(L.until, now)
  const sentence = L.state === 'trial' ? t('local.lic_trial_left', { n: Math.max(0, left ?? 0), date: date(s.m.trial_ends_at) })
    : L.state === 'ok' ? (L.until ? t('local.lic_until', { date: date(lastDay(L.until)), n: Math.max(0, left ?? 0) }) : t('local.lic_lifetime'))
    : L.state === 'grace' ? t('local.lic_grace', { n: Math.max(0, (left ?? 0) + L.grace_days), date: date(lastDay(L.until)) })
    : L.state === 'suspended' ? t('local.lic_suspended_sub')
    : t('local.lic_ended_sub')
  const stoppedReason = L.state === 'suspended' ? shop?.summary?.stopped?.reason ?? null : null
  const hold = shop?.hold ?? null

  const activate = () => run(async () => {
    setProblem(null)
    const text = code.trim()
    if (!text) return
    if (shop) {
      const r = await shop.applyCode(text)
      if (!r.ok) { setProblem(r.problem); return }
    } else if (demo && config) {
      // The demonstration shop is made up and kept in memory: it always takes demonstration codes too.
      const r = await checkCode(text, { keys: [...new Set([...config.licencePublicKeys, DEMO_PUBLIC_KEY])], device: demo.device, inUse, now: new Date() })
      if (!r.ok) { setProblem(r.problem); return }
      await demo.applyLicence(text, r.licence)
    } else return
    await s.reload()
    setCode('')
    toast(t('local.code_applied'))
  })

  const seller = shop ? shop.seller : config?.seller
  const facts: Array<[string, string]> = [
    [t('local.lic_kind'), t(`local.kind_${L.kind}`)],
    [t('local.lic_client'), L.client ?? '—'],
    [t('local.lic_number'), L.id ?? '—'],
    [t('local.lic_tills'), String(L.max_registers)],
    ...(L.until ? [[t('local.lic_paid_until'), date(lastDay(L.until))] as [string, string]] : []),
    ...(L.service_until ? [[t('local.lic_service_until'), date(lastDay(L.service_until))] as [string, string]] : []),
  ]

  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-[1.2fr_1fr]">
      <div className="space-y-4">
        <Card className="p-5">
          <div className="flex flex-wrap items-center gap-2">
            <BadgeCheck className="h-5 w-5 text-brand" />
            <span className="text-[15px] font-extrabold text-ink">{t('local.lic_title')}</span>
            <Badge tone={STATE_TONE[L.state]}>{t(`local.state_${L.state}`)}</Badge>
          </div>
          <p className="mt-2 text-[14px] text-body">{sentence}</p>
          {stoppedReason && <p className="mt-1 text-[13px] text-body">« {stoppedReason} »</p>}
          {hold && <div className="mt-3"><Note tone="bad">{t(`local.hold_${hold}`)}</Note></div>}
          {shop?.unverified && <div className="mt-3"><Note tone="bad">{t('local.lic_unverified')}</Note></div>}
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[13.5px]">
            {facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-body">{k}</dt><dd className="font-semibold text-ink">{v}</dd></div>)}
          </dl>
          <div className="mt-4 text-[13px] font-semibold text-ink">{t('local.lic_parts')}</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone="ok">{t('module.till')}</Badge>
            {PARTS.map((p) => <Badge key={p} tone={s.has(p) ? 'ok' : 'neutral'} className={cx(!s.has(p) && 'line-through opacity-70')}>{t(`module.${p}`)}</Badge>)}
          </div>
        </Card>

        {shop?.link && <SellerLink shop={shop} />}

        {(shop ? shop.keySource === 'demo' : !!demo && !!config?.demoKey) && <Note tone="warn">{t('local.demo_key')}</Note>}
        {shop && shop.keys.length === 0 && <Note tone="warn">{t('local.no_key')}</Note>}

        {(shop || demo) ? (
          <Card className="p-5">
            <div className="flex items-center gap-2 text-[15px] font-extrabold text-ink"><KeyRound className="h-4 w-4 text-brand" />{t('local.code_title')}</div>
            <p className="mt-1 text-[13.5px] text-body">{t('local.code_sub')}</p>
            <textarea className="input mt-3 min-h-[96px] font-mono text-[12.5px]" dir="ltr" spellCheck={false} aria-label={t('local.code_title')}
              value={code} onChange={(e) => { setCode(e.target.value); setProblem(null) }} />
            {problem && <div className="mt-3"><Note tone="bad">{t(`local.code_${problem}`)}</Note></div>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button busy={busy} disabled={!code.trim() || (!!shop && shop.keys.length === 0)} onClick={activate}>{t('local.code_apply')}</Button>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-btn px-3 py-2 text-[13.5px] font-bold text-body hover:bg-panel">
                <FileUp className="h-4 w-4" />{t('local.code_file')}
                <input type="file" className="sr-only" accept=".txt,.hrilic,text/plain" aria-label={t('local.code_file')}
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readFileText(f).then((x) => { setCode(x.trim()); setProblem(null) }) }} />
              </label>
            </div>
          </Card>
        ) : <Note tone="brand">{t('local.lic_cloud')}</Note>}
      </div>

      <div className="space-y-4">
        {device && (
          <Card className="p-5">
            <div className="text-[13px] font-semibold text-body">{t('local.device_code')}</div>
            <div className="mt-1 flex items-center gap-2">
              <span className="num text-[26px] font-extrabold tracking-[.08em] text-ink" dir="ltr">{device}</span>
              {typeof navigator !== 'undefined' && navigator.clipboard && (
                <button type="button" className="rounded-btn p-2 text-body hover:bg-panel" title={t('local.copy')} aria-label={t('local.copy')}
                  onClick={() => { void navigator.clipboard.writeText(device).then(() => toast(t('local.copied'))) }}><Copy className="h-4 w-4" /></button>
              )}
            </div>
            <p className="mt-1 text-[12.5px] text-body">{t('local.device_sub')}</p>
            {shop && <div className="mt-3"><SendCode shop={shop} /></div>}
          </Card>
        )}
        <Card className="p-5">
          <div className="text-[15px] font-extrabold text-ink">{t('local.seller_title')}</div>
          {seller && (seller.name || seller.phone || seller.whatsapp || seller.email) ? (
            <div className="mt-3 space-y-2 text-[14px]">
              {seller.name && <div className="font-bold text-ink">{seller.name}</div>}
              {seller.phone && <a className="flex items-center gap-2 text-brand hover:underline" href={`tel:${seller.phone.replace(/\s+/g, '')}`}><Phone className="h-4 w-4" /><span dir="ltr">{seller.phone}</span></a>}
              {seller.whatsapp && <a className="flex items-center gap-2 text-brand hover:underline" target="_blank" rel="noreferrer" href={`https://wa.me/${seller.whatsapp.replace(/\D/g, '')}`}><MessageCircle className="h-4 w-4" /><span dir="ltr">{seller.whatsapp}</span></a>}
              {seller.email && <a className="flex items-center gap-2 text-brand hover:underline" href={`mailto:${seller.email}`}><Mail className="h-4 w-4" /><span dir="ltr">{seller.email}</span></a>}
            </div>
          ) : <p className="mt-2 text-[13.5px] text-body">{t('local.seller_none')}</p>}
        </Card>
      </div>
    </div>
  )
}

/**
 * "Envoyer mon code au vendeur": a short message in the shop's language, naming the shop, with the line the back
 * office reads (HRI-REQ:<ref>:<computer code>). WhatsApp when the seller's number is known, else e-mail, else a copy.
 */
export function SendCode({ shop, primary }: { shop: LocalShop; primary?: boolean }) {
  const { t } = useI18n()
  const toast = useToast()
  const [shown, setShown] = useState<string | null>(null)
  const seller = shop.seller
  const way = sendWay(seller)
  const name = shop.summary?.shop?.name ?? ''
  const text = `${t('local.req_message', { shop: name })}\n${requestLine(shop.setup.client_ref, shop.device)}`
  const send = async () => {
    const by = await sendToSeller(seller, t('local.req_subject', { shop: name }), text)
    if (by === 'copied') toast(t('local.req_copied'))
    if (by === 'shown') setShown(text)
  }
  const Icon = way === 'whatsapp' ? MessageCircle : way === 'email' ? Mail : Copy
  return (
    <div>
      <Button variant={primary ? 'primary' : 'secondary'} className="w-full" icon={<Icon className="h-4 w-4" />} onClick={() => void send()}>{t('local.req_send')}</Button>
      <p className="mt-1.5 text-center text-[12.5px] text-body">
        {way === 'whatsapp' ? t('local.req_by_whatsapp', { name: seller?.name || seller?.whatsapp || seller?.phone || '' })
          : way === 'email' ? t('local.req_by_email', { name: seller?.name || seller?.email || '' })
          : t('local.req_by_copy')}
      </p>
      {shown && (
        <textarea readOnly className="input mt-2 min-h-[80px] font-mono text-[12.5px]" dir="ltr" aria-label={t('local.req_send')} value={shown}
          onFocus={(e) => e.currentTarget.select()} />
      )}
    </div>
  )
}

/**
 * A licence code that came in the address (#code=…): what it carries, and "Activer cette licence ?". It is applied
 * through the same path as a typed code, with every check; a bad or foreign code says why.
 */
export function ActivateCode({ shop, code, onDone }: { shop: LocalShop; code: string; onDone: (applied: boolean) => void }) {
  const { t, date } = useI18n()
  const toast = useToast()
  const { busy, run } = useAction()
  const [read, setRead] = useState<CodeResult | null>(null)
  const [problem, setProblem] = useState<CodeProblem | null>(null)
  useEffect(() => {
    let alive = true
    shop.readCode(code).then((r) => { if (alive) { setRead(r); if (!r.ok) setProblem(r.problem) } }, () => { if (alive) setProblem('format') })
    return () => { alive = false }
  }, [shop, code])
  const L = read?.licence ?? null
  const activate = () => run(async () => {
    const r = await shop.applyCode(code)
    if (!r.ok) { setProblem(r.problem); return }
    toast(t('local.code_applied'))
    onDone(true)
  })
  return (
    <Modal title={t('local.code_offer_title')} sub={t('local.code_offer_sub')} onClose={() => onDone(false)}
      footer={problem || !L ? <Button variant="secondary" onClick={() => onDone(false)}>{t('local.close')}</Button> : (
        <>
          <Button variant="ghost" onClick={() => onDone(false)}>{t('local.code_offer_later')}</Button>
          <Button busy={busy} onClick={activate}>{t('local.code_apply')}</Button>
        </>
      )}>
      {problem ? <Note tone="bad">{t(`local.code_${problem}`)}</Note> : !L ? <p className="text-[14px] text-body">…</p> : (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[14px]">
            <dt className="text-body">{t('local.lic_kind')}</dt><dd className="font-bold text-ink">{t(`local.kind_${L.kind}`)}</dd>
            <dt className="text-body">{t('local.lic_paid_until')}</dt><dd className="font-bold text-ink">{L.until ? date(lastDay(L.until)) : t('local.kind_lifetime')}</dd>
            <dt className="text-body">{t('local.lic_tills')}</dt><dd className="font-bold text-ink">{L.tills}</dd>
            {L.client && <><dt className="text-body">{t('local.lic_client')}</dt><dd className="font-bold text-ink">{L.client}</dd></>}
          </dl>
          <div>
            <div className="text-[13px] font-semibold text-ink">{t('local.lic_parts')}</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Badge tone="ok">{t('module.till')}</Badge>
              {PARTS.map((p) => { const on = L.modules.includes(p); return <Badge key={p} tone={on ? 'ok' : 'neutral'} className={cx(!on && 'line-through opacity-70')}>{t(`module.${p}`)}</Badge> })}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
