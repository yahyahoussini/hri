// Making a licence code for a client: the database drafts it from his contract, this page signs it with
// the opened key, the database keeps it (and refuses one that does not say what the contract says).
import { signLicence, type Licence } from '../../../src/lib/licence'

type Api = <T = any>(fn: string, args?: Record<string, unknown>) => Promise<T>

export async function signFor(api: Api, client: string, device: string | null, jwk: JsonWebKey): Promise<Record<string, any>> {
  const d = await api<Record<string, any>>('bo_licence_draft', { p_client: client, p_device: device || null })
  const code = await signLicence(d.licence as Licence, jwk)
  return api<Record<string, any>>('bo_licence_save', { p_client: client, p_licence: d.licence, p_code: code, p_public_key: d.public_key, p_reason: d.reason })
}
