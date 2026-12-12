// The backup file of a shop: one text file (.hribak) holding the whole local database,
// with a readable label on top. The shop program writes and restores it; the seller's
// back office can open it to help a client. With a passphrase the database part is
// sealed (AES-GCM), and only the label stays readable.
import { fromB64u, toB64u } from './licence'
import { openBytes, sealBytes, type Sealed } from './strongbox'

export const BACKUP_FORMAT = 'hri-backup-1'
export const BACKUP_EXTENSION = '.hribak'

/** What anyone may read without the passphrase. Nothing here is sensitive. */
export interface BackupLabel {
  format: typeof BACKUP_FORMAT
  made_at: string                                   // ISO instant
  app_version: string
  shop: { org_id: string; name: string; city: string | null }
  device: string | null                             // the computer's code, XXXX-XXXX
  licence_id: string | null
  migrations: string[]                              // the schema files this database had applied
  counts: Record<string, number>                    // a few sizes, to tell backups apart (sales, products, customers…)
  sealed: boolean
}

export interface BackupFile extends BackupLabel {
  /** base64url of the database archive (a gzip tar of the data directory), or its sealed box. */
  data: string | Sealed
  /** 1: the label is tied to the sealed box (AES-GCM additional data). Files made before had no such tie. */
  bound?: 1
}

/** The label's text that a sealed box is tied to: every field but the data, keys in a fixed order. */
function labelText(file: Record<string, unknown>): string {
  const sort = (v: unknown): unknown => Array.isArray(v) ? v.map(sort)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])])) : v
  const { data: _data, ...rest } = file
  return JSON.stringify(sort(rest))
}

export type BackupProblem = 'not_a_backup' | 'needs_passphrase' | 'wrong_passphrase' | 'damaged'

export class BackupError extends Error {
  problem: BackupProblem
  constructor(problem: BackupProblem) { super(problem); this.problem = problem }
}

/** Builds the file's text from the database archive. */
export async function packBackup(label: Omit<BackupLabel, 'format' | 'sealed'>, archive: Uint8Array<ArrayBuffer>, passphrase?: string): Promise<string> {
  const sealed = !!passphrase
  const head: Omit<BackupFile, 'data'> = { format: BACKUP_FORMAT, ...label, sealed, ...(sealed ? { bound: 1 as const } : {}) }
  const file: BackupFile = {
    ...head,
    data: sealed ? await sealBytes(archive, passphrase!, undefined, labelText(head as unknown as Record<string, unknown>)) : toB64u(archive),
  }
  return JSON.stringify(file)
}

/** Reads the label only: enough to show what a file is before restoring or importing it. */
export function readBackupLabel(text: string): BackupLabel {
  let file: any
  try { file = JSON.parse(text) } catch { throw new BackupError('not_a_backup') }
  if (!file || file.format !== BACKUP_FORMAT || typeof file.made_at !== 'string' || !file.shop || typeof file.shop.org_id !== 'string') {
    throw new BackupError('not_a_backup')
  }
  const { data: _data, bound: _bound, ...label } = file
  return { ...label, migrations: Array.isArray(label.migrations) ? label.migrations : [], counts: label.counts ?? {}, sealed: !!label.sealed } as BackupLabel
}

/** Gives the database archive back. A sealed file needs its passphrase. */
export async function unpackBackup(text: string, passphrase?: string): Promise<{ label: BackupLabel; archive: Uint8Array<ArrayBuffer> }> {
  const label = readBackupLabel(text)
  const file = JSON.parse(text) as BackupFile
  const data = file.data
  if (label.sealed) {
    if (!passphrase) throw new BackupError('needs_passphrase')
    try {
      // A file made with the tie must open with its label exactly as written; taking the tie away breaks the seal too.
      return { label, archive: await openBytes(data as Sealed, passphrase, file.bound === 1 ? labelText(file as unknown as Record<string, unknown>) : undefined) }
    } catch (e: any) {
      throw new BackupError(e?.message === 'wrong_passphrase' ? 'wrong_passphrase' : 'damaged')
    }
  }
  if (typeof data !== 'string') throw new BackupError('damaged')
  try { return { label, archive: fromB64u(data) } } catch { throw new BackupError('damaged') }
}

/** hri-al-baraka-2026-12-12-2130.hribak */
export function backupFileName(shopName: string, at = new Date()): string {
  const slug = shopName.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'magasin'
  const p = (n: number) => String(n).padStart(2, '0')
  return `hri-${slug}-${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}${BACKUP_EXTENSION}`
}
