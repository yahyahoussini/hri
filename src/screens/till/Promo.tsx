// The till's promotions and loyalty bits: the "Promo" tag of a line, and the loyalty card given by phone number.
import { useState } from 'react'
import { Tag } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { promoShort, type Promo } from '../../lib/promo'
import { useSession } from '../../lib/session'
import { Button, Field, Modal, useAction } from '../../ui/kit'

/** "Promo -10 % · − 2,00 DH" under a ticket's line: the promotion that priced it and what it saved. */
export function PromoTag({ promo, saving }: { promo: Pick<Promo, 'name' | 'kind' | 'value' | 'buy_qty' | 'pay_qty'>; saving: number; free?: number }) {
  const { t, money } = useI18n()
  return (
    <span data-promo="" title={promo.name} className="inline-flex items-center gap-1 rounded-full bg-ok-tint px-2 py-px text-[11.5px] font-extrabold text-ok">
      <Tag className="h-3 w-3" aria-hidden />{t('promo.tag')} {promoShort(promo, money)}
      {saving > 0 && <span className="num" dir="ltr">· − {money(saving)}</span>}
    </span>
  )
}

/** A walk-in gets a loyalty card in two taps: the button, then the phone number (the card is found when it exists). */
export function LoyaltyCardDialog({ onClose, onCard }: { onClose: () => void; onCard: (customer: any) => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const ok = phone.replace(/\D/g, '').length >= 9
  const save = () => {
    if (!ok || busy) return
    void run(async () => {
      const c = await rpc<any>('loyalty_card', { p_org: s.org, p_phone: phone.trim(), p_name: name.trim() || null })
      onCard(c)
    }, t('promo.card_done'))
  }
  return (
    <Modal title={t('promo.card_title')} sub={t('promo.card_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ok} onClick={save}>{t('promo.card_save')}</Button>
      </>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save() }}>
        <Field label={t('promo.card_phone')}>
          <input className="input num" dir="ltr" type="tel" inputMode="tel" autoFocus value={phone} onChange={(e) => setPhone(e.target.value)} data-testid="card-phone" />
        </Field>
        <Field label={t('promo.card_name')} hint={t('promo.card_name_hint')}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
