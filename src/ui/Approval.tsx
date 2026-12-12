// "Accord d'un responsable": when the back end answers approval_required, a
// manager types their PIN on the cashier's screen and the action is tried again
// with the one-time approval the back end hands out. The refusal names the step
// ("for": the act, its ticket or till, the sum): the window shows it to the manager
// in words and the approval is asked for that step only, so it is good for nothing else.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { KeyRound, ShieldCheck } from 'lucide-react'
import { HriError, rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { Badge, Button, Modal, Note, NumPad, Spinner, cx } from './kit'

/** The step an approval is for, as the back end names it. */
interface Step { act?: string; target?: string; amount?: number; credit?: number; discount_pct?: number; customer?: string }

type Run = <R>(call: (approvalId?: string) => Promise<R>) => Promise<R>
const ApprovalCtx = createContext<Run | null>(null)

export function useApproval(): Run {
  const run = useContext(ApprovalCtx)
  if (!run) throw new Error('ApprovalProvider is missing')
  return run
}

interface Ask { detail: any; resolve: (approvalId: string) => void; reject: (e: unknown) => void }

export function ApprovalProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<Ask | null>(null)
  const run = useCallback<Run>(async (call) => {
    try {
      return await call()
    } catch (e) {
      if (!(e instanceof HriError) || e.code !== 'approval_required') throw e
      const approvalId = await new Promise<string>((resolve, reject) => setAsk({ detail: e.detail, resolve, reject }))
      return await call(approvalId)
    }
  }, [])
  return (
    <ApprovalCtx.Provider value={run}>
      {children}
      {ask && (
        <ApprovalModal
          detail={ask.detail}
          onApproved={(id) => { setAsk(null); ask.resolve(id) }}
          onCancel={() => { setAsk(null); ask.reject(new HriError('cancelled')) }}
        />
      )}
    </ApprovalCtx.Provider>
  )
}

function ApprovalModal({ detail, onApproved, onCancel }: { detail: any; onApproved: (id: string) => void; onCancel: () => void }) {
  const { t, money, qty } = useI18n()
  const { org, demoUsers } = useSession()
  const perms: string[] = detail?.permissions ?? []
  const step: Step | undefined = detail?.for ?? undefined
  const [approvers, setApprovers] = useState<Array<{ user_id: string; full_name: string; role: string }> | null>(null)
  const [who, setWho] = useState<string | null>(null)
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    rpc('list_approvers', { p_org: org, p_permissions: perms }).then((list) => {
      setApprovers(list)
      if (list.length === 1) setWho(list[0].user_id)
    }).catch(() => setApprovers([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = async (code: string) => {
    if (!who || code.length < 4) return
    setBusy(true)
    setProblem(null)
    try {
      const res = await rpc('request_approval', { p_org: org, p_approver: who, p_pin: code, p_permissions: perms, p_for: step ?? null })
      if (res.ok) return onApproved(res.approval_id)
      setPin('')
      setProblem(res.reason === 'wrong_pin' ? t('approval.wrong_pin', { n: res.attempts_left }) : t(`approval.${res.reason}`))
    } catch {
      setProblem(t('err.generic'))
    } finally {
      setBusy(false)
    }
  }
  const key = (k: string) => {
    if (busy) return
    if (k === '⌫') return setPin((p) => p.slice(0, -1))
    const next = (pin + k).slice(0, 6)
    setPin(next)
  }
  const hint = demoUsers?.filter((u) => u.pin).map((u) => `${u.name.split(' ')[0]} ${u.pin}`).join(' · ')

  return (
    <Modal title={t('approval.title')} sub={t('approval.sub')} onClose={onCancel}
      footer={<>
        <Button variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
        <Button onClick={() => submit(pin)} busy={busy} disabled={!who || pin.length < 4} icon={<ShieldCheck className="h-4 w-4" />}>{t('approval.confirm')}</Button>
      </>}>
      <div className="space-y-4">
        <div className="rounded-btn border border-line bg-panel/60 p-3">
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-mute">{t('approval.needed_for')}</div>
          {step?.act && (
            <div className="mb-2 text-[15px] font-bold text-ink" data-testid="approval-step">
              {actLabel(step.act, t)}
              {step.target && <span className="num" dir="ltr"> · {step.target}</span>}
              {step.amount !== undefined && <span> · {t('common.amount')} <span className="num" dir="ltr">{money(step.amount)}</span></span>}
              {step.credit !== undefined && <span> · {t('ticket.on_credit')} <span className="num" dir="ltr">{money(step.credit)}</span></span>}
              {step.discount_pct !== undefined && <span> · {t('ticket.discount')} <span className="num" dir="ltr">{qty(Number(step.discount_pct))} %</span></span>}
              {step.customer && <span> · {t('ticket.customer')} {step.customer}</span>}
              {detail?.requested_by && <span className="block text-[13px] font-normal text-body"><span className="text-mute">{t('ticket.cashier')}</span> {detail.requested_by}</span>}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">{perms.map((p) => <Badge key={p} tone="brand">{t(`perm.${p}`)}</Badge>)}</div>
          {detail?.customer && detail?.credit_limit !== undefined && (
            <div className="mt-2 text-[13px] text-body">{t('approval.ctx_credit', { customer: detail.customer, limit: money(detail.credit_limit), balance: money(detail.balance ?? 0) })}</div>
          )}
          {detail?.max_discount_pct !== undefined && <div className="mt-2 text-[13px] text-body">{t('approval.ctx_discount', { pct: detail.max_discount_pct })}</div>}
        </div>

        {approvers === null ? <Spinner /> : approvers.length === 0 ? <Note tone="bad">{t('approval.nobody')}</Note> : (
          <>
            <div>
              <div className="mb-1.5 text-[12.5px] font-bold text-ink">{t('approval.who')}</div>
              <div className="flex flex-wrap gap-2">
                {approvers.map((a) => (
                  <button key={a.user_id} type="button" onClick={() => { setWho(a.user_id); setPin(''); setProblem(null) }}
                    className={cx('rounded-btn border-2 px-3 py-2 text-start transition', who === a.user_id ? 'border-brand bg-brand-tint' : 'border-line bg-white hover:border-brand-lav')}>
                    <div className="text-[14px] font-bold text-ink">{a.full_name}</div>
                    <div className="text-[12px] text-body">{t(`role.${a.role}`)}</div>
                  </button>
                ))}
              </div>
            </div>
            <div className="mx-auto max-w-[260px]">
              <div className="mb-3 flex items-center justify-center gap-2" dir="ltr" aria-label="PIN">
                <KeyRound className="h-4 w-4 text-mute" />
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <i key={i} className={cx('h-3.5 w-3.5 rounded-full border-2', i < pin.length ? 'border-brand bg-brand' : i < 4 ? 'border-ink/40' : 'border-line')} />
                ))}
              </div>
              <NumPad onKey={key} />
            </div>
            {problem && <Note tone="bad">{problem}</Note>}
            {hint && <p className="text-center text-[12px] text-mute">{t('approval.demo_hint', { pins: hint })}</p>}
          </>
        )}
      </div>
    </Modal>
  )
}

/** The act an approval is for, in words (the name of the step on the screens). */
function actLabel(act: string, t: (key: string) => string): string {
  switch (act) {
    case 'open_drawer': return t('till.open_drawer')
    case 'cash_out': return t('till.cash_out')
    case 'cash_in': return t('till.cash_in')
    case 'void_sale': return t('tickets.void')
    case 'create_sale_return': return t('tickets.return')
    case 'create_sale': return t('move.sale')
    default: return act
  }
}
