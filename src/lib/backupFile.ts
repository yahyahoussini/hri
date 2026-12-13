// The backup file of a shop: one text file (.hribak) holding the whole local database,
// with a readable label on top. The shop program writes and restores it; the seller's
// back office can open it to help a client. With a passphrase the database part is
// sealed (AES-GCM), and only the label stays readable.
//
// A file may also carry the products' pictures (lib/pictures.ts), which are kept beside the
// database. They travel as their own part, so that a program from before the pictures still
// reads the file: in a plain file as the field `pictures`; in a sealed file as a second sealed
// box INSIDE `data` (`data.pictures`), because everything outside `data` is part of the label
// that the seal is tied to.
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
  counts: Record<string, number>                    // a few sizes, to tell backups apart (sales, products, customers…; pictures when the file carries them)
  sealed: boolean
}

export interface BackupFile extends BackupLabel {
  /** base64url of the database archive (a gzip tar of the data directory), or its sealed box (with the pictures' own box inside, if any). */
  data: string | (Sealed & { pictures?: Sealed })
  /** 1: the label is tied to the sealed box (AES-GCM additional data). Files made before had no such tie. */
  bound?: 1
  /** In a file that is not sealed: base64url of the pictures' pack. */
  pictures?: string
}

/** The pictures' box is tied to the same label as the data, plus this word: one box can never be passed off as the other. */
const PICTURES_TIE = '\npictures'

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

/**
 * Builds the file's text from the database archive, and from the pictures' pack when the file is to carry them
 * (the caller then writes their number in label.counts.pictures).
 */
export async function packBackup(label: Omit<BackupLabel, 'format' | 'sealed'>, archive: Uint8Array<ArrayBuffer>, passphrase?: string, pictures?: Uint8Array<ArrayBuffer> | null): Promise<string> {
  const sealed = !!passphrase
  const head: Omit<BackupFile, 'data' | 'pictures'> = { format: BACKUP_FORMAT, ...label, sealed, ...(sealed ? { bound: 1 as const } : {}) }
  if (!sealed) return JSON.stringify({ ...head, data: toB64u(archive), ...(pictures?.length ? { pictures: toB64u(pictures) } : {}) } satisfies BackupFile)
  const tie = labelText(head as unknown as Record<string, unknown>)
  const data: Sealed & { pictures?: Sealed } = await sealBytes(archive, passphrase!, undefined, tie)
  if (pictures?.length) data.pictures = await sealBytes(pictures, passphrase!, undefined, tie + PICTURES_TIE)
  return JSON.stringify({ ...head, data } satisfies BackupFile)
}

/** Reads the label only: enough to show what a file is before restoring or importing it. */
export function readBackupLabel(text: string): BackupLabel {
  let file: any
  try { file = JSON.parse(text) } catch { throw new BackupError('not_a_backup') }
  if (!file || file.format !== BACKUP_FORMAT || typeof file.made_at !== 'string' || !file.shop || typeof file.shop.org_id !== 'string') {
    throw new BackupError('not_a_backup')
  }
  const { data: _data, bound: _bound, pictures: _pictures, ...label } = file
  return { ...label, migrations: Array.isArray(label.migrations) ? label.migrations : [], counts: label.counts ?? {}, sealed: !!label.sealed } as BackupLabel
}

export interface Unpacked {
  label: BackupLabel
  archive: Uint8Array<ArrayBuffer>
  /** The pictures' pack when the file carries one that could be read (see unpackPictures), else null. */
  pictures: Uint8Array<ArrayBuffer> | null
  /** The file says it carries pictures, but they are missing or cannot be opened: the data is good all the same. */
  picturesLost: boolean
}

/** Gives the database archive back, and the pictures' pack when the file has one. A sealed file needs its passphrase. */
export async function unpackBackup(text: string, passphrase?: string): Promise<Unpacked> {
  const label = readBackupLabel(text)
  const file = JSON.parse(text) as BackupFile
  const data = file.data
  const announced = Number(label.counts?.pictures) > 0
  if (label.sealed) {
    if (!passphrase) throw new BackupError('needs_passphrase')
    // A file made with the tie must open with its label exactly as written; taking the tie away breaks the seal too.
    // (The label is everything but `data`; the plain-file field `pictures` has no place in a sealed file.)
    const tie = file.bound === 1 ? labelText(file as unknown as Record<string, unknown>) : undefined
    let archive: Uint8Array<ArrayBuffer>
    try {
      archive = await openBytes(data as Sealed, passphrase, tie)
    } catch (e: any) {
      throw new BackupError(e?.message === 'wrong_passphrase' ? 'wrong_passphrase' : 'damaged')
    }
    const box = (data as { pictures?: Sealed }).pictures
    let pictures: Uint8Array<ArrayBuffer> | null = null
    if (box && tie !== undefined) {
      try { pictures = await openBytes(box, passphrase, tie + PICTURES_TIE) } catch { pictures = null }
    }
    return { label, archive, pictures, picturesLost: !pictures && (announced || !!box) }
  }
  if (typeof data !== 'string') throw new BackupError('damaged')
  let archive: Uint8Array<ArrayBuffer>
  try { archive = fromB64u(data) } catch { throw new BackupError('damaged') }
  let pictures: Uint8Array<ArrayBuffer> | null = null
  if (typeof file.pictures === 'string' && file.pictures) {
    try { pictures = fromB64u(file.pictures) } catch { pictures = null }
  }
  return { label, archive, pictures, picturesLost: !pictures && (announced || file.pictures !== undefined) }
}

/** hri-al-baraka-2026-12-12-2130.hribak */
export function backupFileName(shopName: string, at = new Date()): string {
  const slug = shopName.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'magasin'
  const p = (n: number) => String(n).padStart(2, '0')
  return `hri-${slug}-${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}${BACKUP_EXTENSION}`
}
