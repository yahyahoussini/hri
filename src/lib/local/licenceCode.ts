// Whether a licence code may be used by this shop, on this computer, today.
// Shared by the program installed on the shop's computer and by the demo.
import { daysLeft, readLicence, wrongDevice, type Licence, type LicenceState } from '../licence'

export type CodeProblem = 'format' | 'signature' | 'version' | 'device' | 'older' | 'expired' | 'in_use'
export type CodeResult = { ok: true; licence: Licence; state?: LicenceState } | { ok: false; problem: CodeProblem; licence?: Licence }

/**
 * Checks the signature against the trusted keys, then the computer it was made for, then that it is
 * not older than the code in use, then that its paid days (and days of grace) are not all behind.
 */
export async function checkCode(code: string, o: { keys: string[]; device: string; inUse: Licence | null; now: Date }): Promise<CodeResult> {
  const r = await readLicence(code, o.keys)
  if (!r.ok) return { ok: false, problem: r.reason }
  const licence = r.licence
  if (wrongDevice(licence, o.device)) return { ok: false, problem: 'device', licence }
  if (o.inUse && licence.issued < o.inUse.issued) return { ok: false, problem: 'older', licence }
  if (licence.until && (daysLeft(licence.until, o.now) ?? 0) + (licence.kind === 'trial' ? 0 : licence.grace) < 0) {
    return { ok: false, problem: 'expired', licence }
  }
  return { ok: true, licence }
}
