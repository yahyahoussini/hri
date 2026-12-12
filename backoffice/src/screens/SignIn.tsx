// Sign-in: e-mail and passphrase. Five wrong tries lock the account for a quarter of an hour.
import { useState } from 'react'
import { useI18n } from '../../../src/lib/i18n'
import { Button, Card, Field, Note } from '../../../src/ui/kit'
import { newSecret, passHash, weakRounds } from '../lib/pass'
import { call } from '../lib/store'
import { PassInput } from '../ui/bits'
import { LangSwitch, Wordmark } from '../ui/Frame'

export function SignIn({ email: start, onIn }: { email: string; onIn: (id: string, email: string) => Promise<void> }) {
  const { t } = useI18n()
  const [email, setEmail] = useState(start)
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const go = async () => {
    setBusy(true)
    setProblem(null)
    try {
      const mail = email.trim().toLowerCase()
      const salt = await call<{ salt: string; iterations: number }>('bo_sign_in_start', { p_email: mail })
      const hash = await passHash(pass, salt.salt, salt.iterations)
      const r = await call<{ ok: boolean; id?: string; code?: string; left?: number; minutes?: number }>('bo_sign_in', { p_email: mail, p_hash: hash })
      if (r.ok && r.id) {
        if (weakRounds(salt.iterations)) {
          // Saved by an older version with fewer rounds: kept again the new, slower way (same passphrase).
          try {
            const secret = await newSecret(pass)
            await call('bo_passphrase_upgrade', { p_actor: r.id, p_old_hash: hash, p_salt: secret.salt, p_iterations: secret.iterations, p_hash: secret.hash })
          } catch { /* the next sign-in tries again */ }
        }
        setPass('')
        await onIn(r.id, mail)
        return
      }
      if (r.code === 'bo_locked') setProblem(t('bo.signin.locked', { minutes: r.minutes ?? 15 }))
      else if (r.code === 'bo_account_off') setProblem(t('bo.signin.off'))
      else if (r.left !== undefined && r.left <= 2) setProblem(t('bo.signin.wrong_left', { n: r.left }))
      else setProblem(t('bo.signin.wrong'))
    } catch {
      setProblem(t('bo.boot.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-10">
      <div className="mb-6 flex items-center justify-between gap-3"><Wordmark /><LangSwitch /></div>
      <Card className="p-5">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (email && pass) void go() }}>
          <h1 className="text-[22px] font-extrabold text-ink">{t('bo.signin.title')}</h1>
          <Field label={t('bo.first.email')}>
            <input className="input" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={!start} />
          </Field>
          <Field label={t('bo.first.pass')}><PassInput name="pass" value={pass} onChange={setPass} autoFocus={!!start} /></Field>
          {problem && <Note tone="bad">{problem}</Note>}
          <Button type="submit" busy={busy} disabled={!email || !pass} arrow className="w-full">{t('bo.signin.go')}</Button>
          <p className="text-[12.5px] text-mute">{t('bo.signin.forgot')}</p>
        </form>
      </Card>
    </div>
  )
}
